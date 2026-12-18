// base44/shared/individualResponseHandler.ts
// The athlete-facing training-response handler. Kept out of the entrypoint so the
// scoped reads, the reuse rule and the persistence can be exercised directly.
//
// Deterministic only: no model call and no AI spend. Every number comes from
// base44/shared/individualResponse.ts. A provisional fit is displayed but never
// authorises a plan change.

import { isRecordId } from './ownership.ts';
import { resolveAthleteIntelligenceOwner } from './resolveAthleteIntelligenceOwner.ts';
import { assertPaidPlan } from './planGate.ts';
import { readScopedAthleteRows } from './readScopedAthleteRows.ts';
import { RESPONSE_WINDOW_DAYS } from './individualResponse.ts';
import { buildResponseIntelligence } from './responseIntelligence.ts';
import { thresholdHrOf } from './sessionComparability.ts';
import { firstRow, jsonReply as reply, reusableStored } from './jsonReply.ts';
import { addDays, isCalendarDate, resolveReportDate } from './weeklySynthesis.ts';

const ALLOWED_BODY_KEYS = ['athlete_id', 'today', 'refresh'];
const REUSE_HOURS = 6;

const FIELDS_SESSIONS = [
  'sport', 'duration_minutes', 'duration_seconds', 'distance_km', 'avg_hr', 'max_hr', 'avg_power',
  'efficiency_factor', 'session_trimp', 'session_tss', 'load_source', 'load_coverage_pct',
  'training_plan_session_id', 'zone_seconds', 'zone_method', 'aerobic_decoupling', 'temperature_c',
  'humidity_pct', 'source_format', 'source_provider', 'power_coverage_pct',
];
const FIELDS_WEEKLY = ['week_start', 'status', 'headline', 'load_trend', 'recovery_pace', 'narrative', 'next_week', 'sample'];
const FIELDS_METRICS = ['readiness_score', 'calculated_ctl', 'calculated_atl', 'calculated_tsb'];
const FIELDS_PLAN = ['status', 'prescribed_duration_minutes', 'prescribed_intensity_zone', 'sport'];

function rowsOf(response: any): any[] {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.items)) return response.items;
  if (Array.isArray(response?.data)) return response.data;
  return [];
}

function summaryFor(block: any) {
  const primary = block.models?.[0] ?? null;
  const audit = block.comparability ?? null;
  const excluded =
    audit && audit.excluded > 0
      ? ` ${audit.excluded} of ${audit.assessed} recorded sessions were left out as not comparable.`
      : '';
  if (!primary) {
    return `No sport has enough comparable recorded sessions to fit a personal response yet.${excluded} Record steady sessions with heart rate and distance or power to begin.`;
  }
  const basis =
    primary.basis_domain && primary.basis_domain !== 'unclassified'
      ? ` from ${String(primary.basis_domain).replace(/_/g, ' ')} sessions only`
      : '';
  if (block.status === 'authoritative') {
    const improvement = primary.validation?.improvement_pct;
    const interval = primary.coefficients?.ctl_ci_pct_per_10 ?? [];
    return `${primary.label} response is calibrated on ${primary.sessions} comparable sessions${basis}. Every 10 points of fitness is associated with ${primary.coefficients?.ctl_pct_per_10 > 0 ? '+' : ''}${primary.coefficients?.ctl_pct_per_10}% speed or power per heartbeat (90% interval ${interval[0]}% to ${interval[1]}%). Out of sample it predicts ${improvement}% better than a simple trend.${excluded}`;
  }
  if (block.status === 'provisional') {
    const reasons = (primary.gate?.reasons ?? []).map((reason: string) => reason.replace(/_/g, ' ')).join(', ');
    return `${primary.label} response is fitted on ${primary.sessions} comparable sessions${basis} but has not earned authority: ${reasons}. It is shown with its uncertainty and is not used to authorise a plan change.${excluded}`;
  }
  return `${primary.label} has ${primary.sessions} comparable sessions${basis}, below the minimum needed for a personal fit.${excluded}`;
}

export async function handleIndividualResponse(base44: any, req: Request) {
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  const user = await base44.auth.me().catch(() => null);
  if (!user?.id) return reply({ error: 'Unauthorized' }, 401);

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return reply({ error: 'Invalid request' }, 400);
  }
  if (Object.keys(body).some((key) => !ALLOWED_BODY_KEYS.includes(key))) {
    return reply({ error: 'Unsupported field' }, 400);
  }
  if (!isRecordId(body.athlete_id)) return reply({ error: 'Invalid athlete' }, 400);
  if (body.today !== undefined && !isCalendarDate(body.today)) return reply({ error: 'Invalid date' }, 400);
  if (body.refresh !== undefined && typeof body.refresh !== 'boolean') {
    return reply({ error: 'Invalid refresh flag' }, 400);
  }

  const athleteId = body.athlete_id as string;
  const refresh = body.refresh === true;

  try {
    const athlete = await resolveAthleteIntelligenceOwner(base44, user, athleteId);
    if (!athlete) return reply({ error: 'Athlete not found' }, 404);

    const gate = await assertPaidPlan(base44, user);
    if (!gate.ok) return reply({ gated: true, plan: gate.plan });

    const resolved = resolveReportDate(body.today);
    const today = resolved.date;
    const windowStart = addDays(today, -RESPONSE_WINDOW_DAYS);
    const entities = base44.asServiceRole.entities;

    const storedResponse = await entities.IndividualResponse.filter(
      { athlete_id: athleteId },
      '-generated_at',
      3,
    ).catch(() => null);
    const stored = firstRow(storedResponse);
    if (reusableStored(stored, today, refresh, REUSE_HOURS)) {
      return reply({ success: true, cached: true, response: stored });
    }

    const [sessions, metrics, planSessions, adaptationResponse, weeklyResponse] = await Promise.all([
      readScopedAthleteRows(entities.WorkoutSession, athleteId, windowStart, FIELDS_SESSIONS, 2000, today),
      readScopedAthleteRows(entities.DailyMetrics, athleteId, windowStart, FIELDS_METRICS, 1000, today, false),
      readScopedAthleteRows(
        entities.TrainingPlanSession,
        athleteId,
        today,
        FIELDS_PLAN,
        500,
        addDays(today, 28),
      ),
      entities.AthleteAdaptation?.filter
        ? entities.AthleteAdaptation.filter({ athlete_id: athleteId }, '-generated_at', 1).catch(() => null)
        : Promise.resolve(null),
      entities.WeeklySynthesis?.filter
        ? entities.WeeklySynthesis.filter(
            { athlete_id: athleteId, week_start: { $gte: addDays(today, -70) } },
            '-week_start',
            6,
          ).catch(() => null)
        : Promise.resolve(null),
    ]);

    const adaptation = firstRow(adaptationResponse);
    const weekly = rowsOf(weeklyResponse);
    let proposal = null;
    if (adaptation?.proposal_json) {
      try {
        proposal = JSON.parse(adaptation.proposal_json);
      } catch {
        proposal = adaptation.proposal ?? null;
      }
    } else if (adaptation?.proposal && typeof adaptation.proposal === 'object') {
      proposal = adaptation.proposal;
    }

    const block = buildResponseIntelligence({
      athleteId,
      asOf: today,
      sessions,
      metrics,
      planSessions,
      proposal,
      adaptation,
      weekly,
      tauFitness: athlete.ctl_time_constant_days ?? null,
      tauFatigue: athlete.atl_time_constant_days ?? null,
      thresholdHr: thresholdHrOf(athlete),
      tier: athlete.training_tier_preference ?? null,
    });

    const { development, trajectory, intelligence, ...core } = block;

    const payload = {
      athlete_id: athleteId,
      as_of: today,
      window_start: core.window.start,
      window_end: core.window.end,
      status: core.status,
      confidence: core.confidence,
      primary_sport: core.primary_sport,
      headline: String(core.headline).slice(0, 300),
      summary: summaryFor(core).slice(0, 900),
      models_json: JSON.stringify(core.models).slice(0, 24000),
      domains_json: JSON.stringify(core.domains).slice(0, 16000),
      comparability_json: JSON.stringify(core.comparability).slice(0, 8000),
      development_json: JSON.stringify(development).slice(0, 12000),
      trajectory_json: JSON.stringify(trajectory).slice(0, 10000),
      intelligence_json: JSON.stringify(intelligence).slice(0, 12000),
      intelligence_state: intelligence.state,
      forecast_json: JSON.stringify(core.forecast).slice(0, 8000),
      anomalies_json: JSON.stringify(core.anomalies).slice(0, 8000),
      simulation_json: JSON.stringify(core.simulation).slice(0, 12000),
      current_form: core.current_form,
      evidence_gaps: core.evidence_gaps,
      limitations: core.limitations,
      source: 'deterministic',
      evidence_json: JSON.stringify(core).slice(0, 40000),
      generated_at: new Date().toISOString(),
    };

    const record = stored?.id
      ? await entities.IndividualResponse.update(stored.id, payload)
      : await entities.IndividualResponse.create(payload);

    return reply({ success: true, cached: false, response: record });
  } catch (error: any) {
    console.error('individualResponse failed:', error?.message ?? 'unknown');
    return reply({ error: 'Training response unavailable' }, 503);
  }
}