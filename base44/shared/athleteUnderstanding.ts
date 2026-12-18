import { performanceResponseEvidence } from './performanceResponseEvidence.ts';
import { matchedIntensityRecovery } from './matchedIntensityRecovery.ts';
import { trainingRecoveryAssociation } from './trainingRecoveryAssociation.ts';
import { getOwnedAthlete, isRecordId } from './ownership.ts';
import { evidenceAwareAthleteContext } from './athleteEvidence.ts';
import { summarizeCalendarResponse } from './calendarAdaptation.ts';
import { compareMatchedEffort } from './efficiencyComparisons.ts';
import { runningFitnessEvidence } from './runningFitnessEvidence.ts';
import { auditWorkoutProvenance } from './workoutProvenanceAudit.ts';
import { scienceEvidenceGate } from './scienceEvidenceGate.ts';
import { longitudinalRunningResponse, classifyCoachingInterruption } from './longitudinalRunning.ts';
import { recoveryPatternEvidence } from './recoveryPatternEvidence.ts';
import { athleteTrainingPatterns } from './athleteTrainingPatterns.ts';
import { buildMultisportTrainingTimeline } from './multisportTrainingTimeline.ts';
import { compareRecordedSwimmingPace } from './sportSpecificEvidence.ts';
import { athleteRowsFromResponse, readScopedAthleteRows } from './readScopedAthleteRows.ts';
import { resolveAthleteIntelligenceOwner } from './resolveAthleteIntelligenceOwner.ts';

// Owner-only read API. Never retrieve the menstrual journal or include its
// existence, contents, or consent state in any analysis or AI prompt.
const NO_STORE = { 'Cache-Control': 'private, no-store' };
const MAX_WORKOUT_ROWS = 2000;
const MAX_RECOVERY_ROWS = 1000;
// Recovery rows also carry the calculated load state and readiness score, so the
// adaptation engine can read one owner-scoped source instead of a second query.
const HEALTH_FIELDS = [
  'date', 'hrv', 'resting_hr', 'sleep_duration_hours', 'readiness_score',
  'calculated_ctl', 'calculated_atl', 'calculated_tsb',
];
const WORKOUT_FIELDS = [
  'id', 'athlete_id', 'date', 'sport', 'duration_seconds', 'duration_minutes',
  'distance_km', 'avg_hr', 'avg_power', 'session_trimp', 'session_tss',
  'load_source', 'load_coverage_pct', 'source_provider', 'provider_activity_id',
  'original_recording_sha256', 'source_format', 'training_plan_session_id',
];

function reply(payload: unknown, status = 200) {
  return Response.json(payload, { status, headers: NO_STORE });
}

export function readAthleteWorkoutHistory(entities: any, athleteId: string, earliest: string, through: string) {
  return readScopedAthleteRows(entities.WorkoutSession, athleteId, earliest, WORKOUT_FIELDS, MAX_WORKOUT_ROWS, through);
}

export function readAthleteRecoveryHistory(entities: any, athleteId: string, earliest: string, through: string) {
  return readScopedAthleteRows(entities.DailyMetrics, athleteId, earliest, HEALTH_FIELDS, MAX_RECOVERY_ROWS, through, false);
}

export async function readAthleteEvidenceContext(entities: any, athleteId: string, earliest: string, through: string) {
  const [metricsResult, coachingResult] = await Promise.allSettled([
    entities.DailyMetrics?.filter
      ? readAthleteRecoveryHistory(entities, athleteId, earliest, through)
      : Promise.resolve(null),
    entities.CoachMessage?.filter
      ? entities.CoachMessage.filter({ athlete_id: athleteId }, '-created_date', 101, 0,
        ['athlete_id', 'created_date', 'content_text', 'message_type'])
      : Promise.resolve(null),
  ]);
  const recovery = metricsResult.status === 'fulfilled' &&
    Array.isArray(metricsResult.value) ? metricsResult.value : null;
  const coachRows = coachingResult.status === 'fulfilled'
    ? athleteRowsFromResponse(coachingResult.value) : null;
  // Never accept a partial 101-row page, foreign record, or uncertain
  // source as proof that a training restriction was absent.
  const coaching = coachRows && coachRows.length <= 100 &&
    coachRows.every(row => row?.athlete_id === athleteId)
    ? coachRows : null;
  return {
    recovery,
    coaching,
    dataSources: {
      workouts: 'verified_owner_scoped',
      recovery: recovery === null ? 'unavailable' : 'owner_scoped',
      coaching: coaching === null ? 'unavailable' : 'owner_scoped',
    },
  };
}

export function buildCombinedAthleteUnderstanding(
  workouts: any[], recovery: unknown, referenceDate: string,
  coaching: any[] | null = null,
) {
  const evidence = evidenceAwareAthleteContext(workouts, recovery, referenceDate);
  if (evidence.state !== 'available') {
    return { state: 'unavailable', reason: 'invalid_history_or_date' };
  }
  const calendar = summarizeCalendarResponse(workouts, referenceDate);
  const running = compareMatchedEffort(workouts, referenceDate, 'running');
  const cycling = compareMatchedEffort(workouts, referenceDate, 'cycling');
  const swimming = compareRecordedSwimmingPace(workouts, referenceDate);
  const provenance = auditWorkoutProvenance(workouts);
  const runningEvidence = runningFitnessEvidence(workouts, referenceDate);
  const timeline = buildMultisportTrainingTimeline(workouts, referenceDate);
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
    matched_efforts: { running, cycling, swimming },
    running_fitness_evidence: runningEvidence,
    workout_provenance: provenance,
    longitudinal_running: longitudinal,
    multisport_training_timeline: timeline,
    training_patterns: athleteTrainingPatterns(timeline, provenance),
    recovery_patterns: recoveryPatternEvidence(recovery, referenceDate),
    training_recovery_association: trainingRecoveryAssociation(workouts, recovery, referenceDate),
    matched_intensity_recovery: matchedIntensityRecovery(workouts, recovery, referenceDate),
    performance_response: performanceResponseEvidence(workouts, recovery, referenceDate),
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
  const body = await req.json().catch(() => ({}));
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => key !== 'athlete_id') ||
      (body.athlete_id !== undefined && !isRecordId(body.athlete_id))) {
    return reply({ error: 'Invalid athlete request' }, 400);
  }
  try {
    // An explicit athlete ID prevents stale User.profile links or multiple
    // profiles from silently selecting a different athlete than the UI shows.
    // Backwards-compatible empty requests still use the existing owner lookup.
    let athlete = body.athlete_id
      ? await resolveAthleteIntelligenceOwner(base44,user,body.athlete_id)
      : await getOwnedAthlete(base44, user.id);
    // A failed direct read may recover through a strictly creator-scoped
    // filter. A resolved persisted verified link has already been authorized
    // by the helper and must not be overwritten by this legacy fallback.
    if (body.athlete_id && !athlete) {
      const response = await base44.asServiceRole.entities.AthleteProfile.filter(
        { created_by_id: user.id }, '-updated_date', 50,
      ).catch(() => null);
      const owned = athleteRowsFromResponse(response);
      athlete = owned && owned.length < 50
        ? owned.find(row => row?.id === body.athlete_id &&
            row.created_by_id === user.id) ?? null : null;
    }
    if (!athlete?.id || (!body.athlete_id && athlete.created_by_id !== user.id) ||
        (body.athlete_id && athlete.id !== body.athlete_id)) {
      return reply({ error: 'Athlete not found', reason: 'profile_unverified' }, 404);
    }
    const entities = base44.asServiceRole.entities;
    // Verified workouts are the authoritative requirement for the history chart.
    // Recovery and coaching data are optional *contexts*: their absence must
    // not hide existing recorded sessions or imply that restrictions cleared.
    if (!entities.WorkoutSession?.filter) {
      return reply({ state: 'unavailable', reason: 'workout_source_unavailable' }, 503);
    }
    const now = Date.now();
    const todayUtc = new Date(now).toISOString().slice(0, 10);
    const earliest = new Date(now-90*86_400_000).toISOString().slice(0,10);
    let history: any[];
    try {
      history=await readAthleteWorkoutHistory(entities, athlete.id, earliest, todayUtc);
    } catch (err) {
      // Only safe categories, never athlete IDs or backend exception bodies.
      const reason=err instanceof Error && err.message==='history_exceeds_limit'
        ? 'workout_history_limit' : err instanceof Error &&
          err.message==='invalid_owner_history' ? 'workout_history_identity' :
          'workout_history_unavailable';
      return reply({state:'unavailable',reason},503);
    }
    const { recovery, coaching, dataSources } = await readAthleteEvidenceContext(
      entities, athlete.id, earliest, todayUtc,
    );
    return reply({
      ...buildCombinedAthleteUnderstanding(history, recovery, todayUtc, coaching),
      data_sources: dataSources,
    });
  } catch (error) {
    // Never log provider exception bodies, which can contain athlete data.
    console.warn('athleteUnderstanding', 'analysis_unavailable');
    return reply({ state: 'unavailable', reason: 'analysis_unavailable' }, 503);
  }
}