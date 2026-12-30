// base44/functions/athleteAdaptation/entry.ts
// Builds (or returns) the rolling multi-week adaptation assessment for an athlete.
//
// Deterministic only: no model call and no AI spend. The handler owns the scoped
// reads, the reuse rule and the persistence; every number comes from
// base44/shared/athleteAdaptation.ts, and the bounded plan adjustment comes from
// base44/shared/adaptiveProposal.ts. Any change to the plan still requires the
// athlete's explicit approval through the existing signed proposal path.

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { isRecordId } from '../../shared/ownership.ts';
import { resolveAthleteIntelligenceOwner } from '../../shared/resolveAthleteIntelligenceOwner.ts';
import { assertPaidPlan } from '../../shared/planGate.ts';
import { readScopedAthleteRows } from '../../shared/readScopedAthleteRows.ts';
import {
  ADAPTATION_WEEKS,
  buildAdaptationBlock,
} from '../../shared/athleteAdaptation.ts';
import { proposeAdaptation } from '../../shared/adaptiveProposal.ts';
import { firstRow, jsonReply as reply, reusableStored } from '../../shared/jsonReply.ts';
import { addDays, isCalendarDate, resolveReportDate, weekStartOf } from '../../shared/weeklySynthesis.ts';

const ALLOWED_BODY_KEYS = ['athlete_id', 'today', 'refresh'];
const REUSE_HOURS = 6;

const FIELDS_SESSIONS = [
  'sport', 'duration_minutes', 'duration_seconds', 'distance_km', 'avg_hr', 'avg_power',
  'session_trimp', 'session_tss', 'load_source', 'load_coverage_pct', 'training_plan_session_id',
];
const FIELDS_METRICS = [
  'readiness_score', 'sleep_duration_hours', 'hrv', 'resting_hr',
  'calculated_ctl', 'calculated_atl', 'calculated_tsb',
];
const FIELDS_PLAN = ['status', 'prescribed_duration_minutes', 'prescribed_intensity_zone', 'sport'];

function headlineFor(block: any, proposal: any) {
  const classification = block.classification;
  const consistency = block.consistency;
  if (!consistency.sufficient) {
    return `Not enough recorded weeks to call a direction yet (${consistency.complete_weeks_with_training} of ${consistency.complete_weeks} completed weeks hold training).`;
  }
  if (classification.state === 'progressing') {
    return `Performance is responding: speed or power per heartbeat ${block.performance.ef_delta_pct > 0 ? 'up' : 'down'} ${Math.abs(block.performance.ef_delta_pct)}% across matched recorded sessions.`;
  }
  if (classification.state === 'detraining') {
    return 'Recorded training load and measured performance have both fallen over the recent block.';
  }
  if (classification.state === 'maintaining') {
    return 'Load is steady and performance is holding; training is being absorbed at the current level.';
  }
  if (block.performance.available) {
    return 'The recorded signals disagree, so no direction is claimed from them yet.';
  }
  const delta = block.load?.delta_pct;
  if (typeof delta === 'number' && delta >= 8) {
    return block.recovery?.pace === 'lagging'
      ? 'Load is rising and being completed, but recovery is not keeping pace and performance change is not measured.'
      : 'Load is rising and being completed, but performance change is not measured.';
  }
  if (typeof delta === 'number' && delta <= -15) {
    return 'Load is below the prior month with no measured performance decline, so lost fitness is not claimed.';
  }
  return proposal?.decision === 'preserve'
    ? 'Load is changing but no measured performance signal confirms the response yet.'
    : 'The recorded evidence does not establish a direction yet.';
}

export default async function (req: Request) {
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  const base44 = createClientFromRequest(req);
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
    const windowStart = addDays(weekStartOf(today), -7 * ADAPTATION_WEEKS);
    const entities = base44.asServiceRole.entities;

    const storedResponse = await entities.AthleteAdaptation.filter(
      { athlete_id: athleteId },
      '-generated_at',
      3,
    ).catch(() => null);
    const stored = firstRow(storedResponse);
    if (reusableStored(stored, today, refresh, REUSE_HOURS)) {
      return reply({ success: true, cached: true, adaptation: stored });
    }

    const [sessions, metrics, planSessions, synthesisResponse, activePlanResponse] = await Promise.all([
      readScopedAthleteRows(entities.WorkoutSession, athleteId, windowStart, FIELDS_SESSIONS, 2000, today),
      readScopedAthleteRows(entities.DailyMetrics, athleteId, windowStart, FIELDS_METRICS, 1000, today, false),
      readScopedAthleteRows(entities.TrainingPlanSession, athleteId, windowStart, FIELDS_PLAN, 1000, addDays(today, 28)),
      entities.WeeklySynthesis?.filter
        ? entities.WeeklySynthesis.filter({ athlete_id: athleteId }, '-week_start', 8).catch(() => null)
        : Promise.resolve(null),
      entities.TrainingPlan.filter({ athlete_id: athleteId, status: 'active' }, '-created_date', 1).catch(() => null),
    ]);

    const syntheses = Array.isArray(synthesisResponse)
      ? synthesisResponse
      : Array.isArray(synthesisResponse?.data)
        ? synthesisResponse.data
        : [];
    const activePlan = firstRow(activePlanResponse);

    const block = buildAdaptationBlock({
      athleteId,
      asOf: today,
      tier: athlete.training_tier_preference || null,
      sessions,
      metrics,
      planSessions,
      syntheses,
      hasActivePlan: Boolean(activePlan),
    });

    const upcoming = planSessions
      .filter((row) => row?.status === 'pending' && typeof row?.date === 'string' && row.date >= today)
      .map((row) => ({ ...row, id: row.id }))
      .sort((a, b) => (a.date < b.date ? -1 : 1));

    const proposal = proposeAdaptation({
      adaptation: block,
      upcoming,
      today,
      tier: athlete.training_tier_preference || null,
      startCtl: block.load?.ctl ?? null,
      startAtl: block.load?.atl ?? null,
      tauFitness: athlete.ctl_time_constant_days ?? null,
      tauFatigue: athlete.atl_time_constant_days ?? null,
      primarySport: block.performance?.sport ?? null,
    });

    const classification = block.classification;
    const payload = {
      athlete_id: athleteId,
      as_of: today,
      window_start: block.window.start,
      window_end: block.window.end,
      status: block.window.sufficient ? 'complete' : 'insufficient',
      state: classification.state,
      confidence: classification.confidence,
      headline: headlineFor(block, proposal),
      summary: `${classification.explanation} ${proposal.summary}`.trim().slice(0, 900),
      explanation: classification.explanation,
      classification_basis: classification.basis,
      what_would_change_it: classification.what_would_change_it,
      signals: block.signals,
      working: block.working,
      not_working: block.notWorking,
      evidence_gaps: block.evidence_gaps,
      evidence_coverage: block.evidence_coverage,
      weekly_history: block.weekly_history,
      weeks_with_synthesis: block.weeks_with_synthesis,
      consistency: {
        sufficient: block.consistency.sufficient,
        complete_weeks: block.consistency.complete_weeks,
        complete_weeks_with_training: block.consistency.complete_weeks_with_training,
        recent_sessions_per_week: block.consistency.recent_sessions_per_week,
        prior_sessions_per_week: block.consistency.prior_sessions_per_week,
        trend: block.consistency.trend,
        longest_gap_days: block.consistency.longest_gap_days,
      },
      adherence: {
        available: block.adherence.available,
        completion_pct: block.adherence.completion_pct,
        prior_completion_pct: block.adherence.prior_completion_pct,
        trend: block.adherence.trend,
        skipped: block.adherence.skipped,
        partial: block.adherence.partial,
        modified: block.adherence.modified,
        excess: block.adherence.excess,
        has_active_plan: block.adherence.has_active_plan,
      },
      load_state: {
        ctl: block.load.ctl,
        atl: block.load.atl,
        tsb: block.load.tsb,
        atl_ctl_ratio: block.load.atl_ctl_ratio,
        ramp_pct_per_week: block.load.ramp_pct_per_week,
        delta_pct: block.load.delta_pct,
        monotony: block.load.monotony,
        strain: block.load.strain,
        progression_risk: block.load.progression_risk,
        form_state: block.load.form_state,
      },
      performance: {
        available: block.performance.available,
        reason: block.performance.reason,
        sport: block.performance.sport,
        unit: block.performance.unit,
        ef_delta_pct: block.performance.ef_delta_pct,
        sessions_recent: block.performance.sessions_recent,
        sessions_prior: block.performance.sessions_prior,
      },
      recovery: {
        available: block.recovery.available,
        pace: block.recovery.pace,
        readiness_recent: block.recovery.readiness_recent,
        readiness_prior: block.recovery.readiness_prior,
        readiness_delta: block.recovery.readiness_delta,
        hrv_delta_pct: block.recovery.hrv_delta_pct,
        days_recent: block.recovery.days_recent,
      },
      proposal,
      proposal_json: JSON.stringify(proposal).slice(0, 12000),
      source: 'deterministic',
      evidence_json: JSON.stringify(block).slice(0, 20000),
      generated_at: new Date().toISOString(),
    };

    const record = stored?.id
      ? await entities.AthleteAdaptation.update(stored.id, payload)
      : await entities.AthleteAdaptation.create(payload);

    return reply({ success: true, cached: false, adaptation: record });
  } catch (error: any) {
    console.error('athleteAdaptation failed:', error?.message ?? 'unknown');
    return reply({ error: 'Adaptation assessment unavailable' }, 503);
  }
}