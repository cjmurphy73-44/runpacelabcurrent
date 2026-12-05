import { isRecordId } from './ownership.ts';
import { resolveAthleteIntelligenceOwner } from './resolveAthleteIntelligenceOwner.ts';
import { assertPaidPlan } from './planGate.ts';
import { claimAiAllowance } from './aiGuard.ts';
import { buildCombinedAthleteUnderstanding, readAthleteEvidenceContext, readAthleteWorkoutHistory } from './athleteUnderstanding.ts';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const respond = (value: unknown, status = 200) => Response.json(value, { status, headers: NO_STORE });
// This is intentionally a closed, derived-data-only prompt. No arbitrary
// client instructions, raw workouts, coach messages, or journal material.
export function buildDeepDivePrompt(observations: any): string | null {
  if (observations?.state !== 'observational_only' || observations.schema_version !== 5) return null;
  const safe = {
    reference_date: observations.reference_date,
    time_basis: observations.time_basis,
    history: observations.history,
    calendar_load_response: observations.calendar_load_response,
    matched_efforts: observations.matched_efforts,
    multisport_training_timeline: observations.multisport_training_timeline,
    running_fitness_evidence: observations.running_fitness_evidence,
    workout_provenance: observations.workout_provenance,
    longitudinal_running: observations.longitudinal_running,
    science_evidence_gate: observations.science_evidence_gate,
    evidence_sources: observations.data_sources,
    limits: observations.limits,
  };
  const serialized = JSON.stringify(safe);
  if (!serialized || serialized.length > 18000) return null;
  return `You are TrainPaceLab's evidence interpreter. Explain verified, observed endurance training across running, cycling, swimming and other recorded sports.
Only use the server-computed observations below. Distinguish running pace at matched HR, cycling power at matched HR, and descriptive swimming seconds per 100 m; never equate these distinct metrics. Separate recorded facts, modelled metrics, and unknowns. A missing recording is not rest. Summary-estimated load is not verified second-by-second data. Never infer a performance improvement from CTL, training volume, swimming pace associations or HRV alone. Swimming pool length, stroke, current, turns and open-water conditions are unverified. Report data gaps, unverified durability, uncertain provenance, insufficient comparisons, and possible duplicate identities clearly.
Do not diagnose injury, illness, menstrual cycle, fertility, hormonal causes, readiness to return or training safety. Never suggest increasing training volume, overriding restrictions, changing prescriptions, or modifying plans automatically. Do not imply that coach restrictions have been cleared. If the recovery or coaching source is unavailable, explicitly label those as unknown, not clear/normal. No health journal or private messages were provided.
Write an athlete-friendly markdown report with four concise sections: 'What is recorded', 'What the evidence supports', 'What remains uncertain', 'What to review next'. Mention specific disciplines only when present in evidence. For each metric discussed, state the evidence quality. Prefer practical actions to verify recordings, review splits and inspect existing training plans rather than prescribing intensity. Maximum 500 words.
OBSERVATIONS: ${serialized}`;
}

export async function handleDeepDive(base44: any, req: Request) {
  if (req.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  const user = await base44.auth.me().catch(() => null);
  if (!user?.id) return respond({ error: 'Unauthorized' }, 401);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== 1 || !isRecordId(body.athlete_id)) {
    return respond({ error: 'Only a valid athlete_id is accepted' }, 400);
  }
  const athleteId = body.athlete_id;
  try {
    const athlete = await resolveAthleteIntelligenceOwner(base44, user, athleteId);
    if (!athlete) {
      return respond({ error: 'Athlete not found' }, 404);
    }
    const plan = await assertPaidPlan(base44, user);
    if (!plan.ok) return respond({ error: 'Deep Dive requires a Pro plan', plan: plan.plan }, 402);
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const earliest = new Date(now - 90 * 86400000).toISOString().slice(0, 10);
    const entities = base44.asServiceRole.entities;
    const workouts = await readAthleteWorkoutHistory(entities, athleteId, earliest, today);
    const { recovery, coaching, dataSources } = await readAthleteEvidenceContext(
      entities, athlete.id, earliest, today,
    );
    const observations = {
      ...buildCombinedAthleteUnderstanding(
        workouts, recovery, today, coaching,
      ),
      data_sources: dataSources,
    };
    const prompt = buildDeepDivePrompt(observations);
    if (!prompt) return respond({ error: 'Verified training observations are currently unavailable', state: 'evidence_unavailable' }, 503);
    // Only claim an AI slot after all ownership, provenance and history checks pass.
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(prompt));
    const requestKey = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    const allowance = await claimAiAllowance(base44, {
      action: 'ai_deep_dive', athleteId, userId: user.id, requestKey,
    });
    if (allowance.duplicate) {
      return respond({ error: 'The same Deep Dive was requested recently. Wait a minute before requesting it again.' }, 429);
    }
    if (!allowance.ok) return respond({ error: 'Deep Dive usage limit reached' }, 429);
    const result = await base44.asServiceRole.integrations.Core.InvokeLLM({ prompt });
    if (typeof result !== 'string' || !result.trim() || result.length > 20000) {
      return respond({ error: 'Deep Dive report could not be verified', state: 'report_unavailable' }, 503);
    }
    return respond({
      success: true, result, source: 'server_verified_observations',
      as_of: observations.reference_date, evidence_state: observations.state,
      advisory_only: true,
    });
  } catch {
    return respond({ error: 'Verified training analysis is temporarily unavailable', state: 'data_unavailable' }, 503);
  }
}
