import { getOwnedAthlete } from './ownership.ts';
import { evidenceAwareAthleteContext } from './athleteEvidence.ts';
import { summarizeCalendarResponse } from './calendarAdaptation.ts';
import { compareMatchedEffort } from './efficiencyComparisons.ts';
import { runningFitnessEvidence } from './runningFitnessEvidence.ts';
import { auditWorkoutProvenance } from './workoutProvenanceAudit.ts';
import { scienceEvidenceGate } from './scienceEvidenceGate.ts';
import { longitudinalRunningResponse, classifyCoachingInterruption } from './longitudinalRunning.ts';

// Owner-only read API. Never retrieve the menstrual journal or include its
// existence, contents, or consent state in any analysis or AI prompt.
const NO_STORE = { 'Cache-Control': 'private, no-store' };
const MAX_WORKOUT_ROWS = 2000;
const MAX_RECOVERY_ROWS = 1000;
const PAGE_SIZE = 250;
const HEALTH_FIELDS = ['date', 'hrv', 'resting_hr', 'sleep_duration_hours'];
const WORKOUT_FIELDS = [
  'id', 'athlete_id', 'date', 'sport', 'duration_seconds', 'duration_minutes',
  'distance_km', 'avg_hr', 'avg_power', 'session_trimp', 'session_tss',
  'load_source', 'load_coverage_pct', 'source_provider', 'provider_activity_id',
  'original_recording_sha256', 'source_format',
];

function reply(payload: unknown, status = 200) {
  return Response.json(payload, { status, headers: NO_STORE });
}

async function readScoped(entity: any, athleteId: string, fields: string[], maxRows: number) {
  // Only the recent 90-day window is relevant to these comparisons. Avoid
  // loading years of older activities and failing for experienced athletes.
  const earliestDate = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const rows: any[] = [];
  for (let offset = 0; offset < maxRows; offset += PAGE_SIZE) {
    const page = await entity.filter({ athlete_id: athleteId, date: { $gte: earliestDate } }, '-date', PAGE_SIZE, offset,
      ['athlete_id', ...fields.filter(f => f !== 'athlete_id')]);
    if (!Array.isArray(page) || page.length > PAGE_SIZE) throw new Error('History page unavailable');
    if (page.some(row => row?.athlete_id !== athleteId)) throw new Error('Foreign athlete row');
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
  // A partial history cannot support confident comparisons. Fail closed.
  throw new Error('History exceeds read boundary');
}

export function buildCombinedAthleteUnderstanding(
  workouts: any[], recovery: any[], referenceDate: string,
  coaching: any[] | null = null,
) {
  const evidence = evidenceAwareAthleteContext(workouts, recovery, referenceDate);
  if (evidence.state !== 'available') {
    return { state: 'unavailable', reason: 'invalid_history_or_date' };
  }
  const calendar = summarizeCalendarResponse(workouts, referenceDate);
  const running = compareMatchedEffort(workouts, referenceDate, 'running');
  const cycling = compareMatchedEffort(workouts, referenceDate, 'cycling');
  const provenance = auditWorkoutProvenance(workouts);
  const runningEvidence = runningFitnessEvidence(workouts, referenceDate);
  const longitudinal = longitudinalRunningResponse(workouts, referenceDate,
    classifyCoachingInterruption(coaching, referenceDate),
    { historyComplete: provenance.state === 'source_metadata_audit_only' &&
        provenance.trustworthy_longitudinal_uniqueness,
      coachSourceComplete: Array.isArray(coaching) });
  return {
    state: 'observational_only',
    schema_version: 5,
    reference_date: referenceDate,
    time_basis: 'UTC_calendar_day',
    history: evidence,
    calendar_load_response: calendar,
    matched_efforts: { running, cycling },
    running_fitness_evidence: runningEvidence,
    workout_provenance: provenance,
    longitudinal_running: longitudinal,
    science_evidence_gate: scienceEvidenceGate(provenance, longitudinal, runningEvidence),
    privacy: { journal_included: false, coach_access_to_journal: false },
    limits: [
      'This report is read-only and cannot diagnose health, injury, fertility or overtraining.',
      'No recorded workout on a day does not prove rest.',
      'An association between recorded effort and speed or power does not prove physiological adaptation.',
      'Weather, terrain, fatigue, pauses and sensor configuration may differ between sessions.',
    ],
  };
}

export async function handleAthleteUnderstanding(base44: any, req: Request) {
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const user = await base44.auth.me().catch(() => null);
  if (!user?.id) return reply({ error: 'Unauthorized' }, 401);
  try {
    const athlete = await getOwnedAthlete(base44, user.id);
    if (!athlete?.id || athlete.created_by_id !== user.id) {
      return reply({ error: 'Athlete not found' }, 404);
    }
    const entities = base44.asServiceRole.entities;
    if (!entities.WorkoutSession || !entities.DailyMetrics || !entities.CoachMessage) {
      return reply({ state: 'unavailable', reason: 'data_source_unavailable' }, 503);
    }
    const [workouts, recovery, coaching] = await Promise.all([
      readScoped(entities.WorkoutSession, athlete.id, WORKOUT_FIELDS, MAX_WORKOUT_ROWS),
      readScoped(entities.DailyMetrics, athlete.id, HEALTH_FIELDS, MAX_RECOVERY_ROWS),
      entities.CoachMessage.filter({ athlete_id: athlete.id }, '-created_date', 101, 0,
        ['athlete_id', 'created_date', 'content_text', 'message_type']),
    ]);
    if (!Array.isArray(coaching) || coaching.length > 100 ||
      coaching.some(row => row?.athlete_id !== athlete.id)) throw new Error('Coaching provenance unavailable');
    const todayUtc = new Date().toISOString().slice(0, 10);
    return reply(buildCombinedAthleteUnderstanding(workouts, recovery, todayUtc, coaching));
  } catch (error) {
    console.warn('athleteUnderstanding', error instanceof Error ? error.name : 'ReadFailure');
    return reply({ state: 'unavailable', reason: 'history_unavailable' }, 503);
  }
}
