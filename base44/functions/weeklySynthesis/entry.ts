// base44/functions/weeklySynthesis/entry.ts
// Builds (or returns) one weekly training synthesis for an athlete.
//
// Order of work, deliberately: verify the caller owns the athlete, resolve the
// athlete's own calendar week, read only that athlete's rows, compute the
// deterministic block, then ask the model. Every model sentence is screened
// against the block before it is stored, so a claim the athlete's data cannot
// support never reaches the card. A week with no workouts and no plan is stored
// as "insufficient" without spending a model call.

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { isRecordId } from '../../shared/ownership.ts';
import { resolveAthleteIntelligenceOwner } from '../../shared/resolveAthleteIntelligenceOwner.ts';
import { assertPaidPlan } from '../../shared/planGate.ts';
import { claimAiAllowance } from '../../shared/aiGuard.ts';
import { readScopedAthleteRows } from '../../shared/readScopedAthleteRows.ts';
import {
  addDays,
  buildSynthesisPrompt,
  buildWeeklyBlock,
  isCalendarDate,
  mergeSynthesis,
  resolveReportDate,
  screenSynthesis,
  shouldReuseStored,
  synthesisWeekKey,
  weekStartOf,
  weekWindow,
  SYNTHESIS_SCHEMA,
} from '../../shared/weeklySynthesis.ts';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const reply = (body: any, status = 200) => Response.json(body, { status, headers: NO_STORE });
const ALLOWED_BODY_KEYS = ['athlete_id', 'today', 'refresh'];

const FIELDS_SESSIONS = [
  'sport', 'duration_minutes', 'duration_seconds', 'distance_km',
  'session_trimp', 'session_tss', 'load_source', 'load_coverage_pct',
  'training_plan_session_id',
];
const FIELDS_METRICS = [
  'readiness_score', 'sleep_duration_hours', 'hrv', 'resting_hr',
  'calculated_ctl', 'calculated_atl', 'calculated_tsb', 'confirmed_rest',
];
const FIELDS_PLAN = ['status', 'prescribed_duration_minutes', 'prescribed_intensity_zone', 'sport'];

function sampleFrom(block: any) {
  return {
    sessions: block.totals.sessions,
    minutes: block.totals.minutes ?? 0,
    load: block.totals.load ?? 0,
    load_per_day: block.totals.load_per_day ?? null,
    baseline_load_per_day: block.baseline.baseline_load_per_day ?? null,
    delta_load_per_day_pct: block.baseline.delta_load_per_day_pct ?? null,
    verified_load_share_pct: block.totals.verified_load_share_pct ?? 0,
    baseline_weeks_with_data: block.baseline.weeks_with_data,
    baseline_sufficient: block.baseline.sufficient,
    recovery_days: block.recovery.days_with_data,
    readiness_avg: block.recovery.readiness_avg ?? null,
    plan_available: block.plan.available,
    plan_active: block.plan.active_plan === true,
    plan_planned: block.plan.planned ?? 0,
    plan_completed: block.plan.completed ?? 0,
    week_partial: block.week.partial,
    days_elapsed: block.week.days_elapsed,
  };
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
  if (body.today !== undefined && !isCalendarDate(body.today)) {
    return reply({ error: 'Invalid date' }, 400);
  }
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
    const window = weekWindow(weekStartOf(resolved.date));
    const entities = base44.asServiceRole.entities;

    const storedResponse = await entities.WeeklySynthesis.filter(
      { athlete_id: athleteId, week_start: window.start },
      '-created_date',
      1,
    ).catch(() => null);
    const stored = Array.isArray(storedResponse)
      ? storedResponse[0] ?? null
      : Array.isArray(storedResponse?.data)
        ? storedResponse.data[0] ?? null
        : null;

    if (shouldReuseStored(stored, refresh)) {
      return reply({ success: true, cached: true, synthesis: stored });
    }

    const [sessions, metrics, planSessions, activePlanResponse] = await Promise.all([
      readScopedAthleteRows(
        entities.WorkoutSession,
        athleteId,
        addDays(window.start, -28),
        FIELDS_SESSIONS,
        1000,
        window.end,
      ),
      readScopedAthleteRows(
        entities.DailyMetrics,
        athleteId,
        addDays(window.start, -7),
        FIELDS_METRICS,
        500,
        window.end,
        false,
      ),
      readScopedAthleteRows(
        entities.TrainingPlanSession,
        athleteId,
        window.start,
        FIELDS_PLAN,
        250,
        window.end,
      ),
      // Whether a plan exists at all, so a plan with nothing scheduled this week is
      // never reported as "no plan".
      entities.TrainingPlan.filter(
        { athlete_id: athleteId, status: 'active' },
        '-created_date',
        1,
      ).catch(() => null),
    ]);

    const activePlan = Array.isArray(activePlanResponse)
      ? activePlanResponse[0] ?? null
      : Array.isArray(activePlanResponse?.data)
        ? activePlanResponse.data[0] ?? null
        : null;

    const block = buildWeeklyBlock({
      athleteId,
      window,
      reportDate: resolved.date,
      dateBasis: resolved.basis,
      tier: athlete.training_tier_preference || null,
      sessions,
      metrics,
      planSessions,
      hasActivePlan: Boolean(activePlan),
      activePlanTitle: typeof activePlan?.plan_title === 'string' ? activePlan.plan_title : null,
    });

    const baseRecord = {
      athlete_id: athleteId,
      week_start: window.start,
      week_end: window.end,
      top_sessions: block.top_sessions,
      evidence_gaps: block.evidence_gaps,
      sample: sampleFrom(block),
      report_date_basis: resolved.basis,
      evidence_json: JSON.stringify(block).slice(0, 20000),
      generated_at: new Date().toISOString(),
    };

    const persist = async (payload: any) =>
      stored?.id
        ? entities.WeeklySynthesis.update(stored.id, payload)
        : entities.WeeklySynthesis.create({ ...baseRecord, ...payload });

    // An empty week needs no model call: there is nothing to interpret.
    if (block.totals.sessions === 0 && !block.plan.available) {
      const empty = mergeSynthesis(block, null);
      const record = await persist({
        ...baseRecord,
        status: 'insufficient',
        headline: empty.headline,
        narrative: empty.narrative,
        completed_vs_planned: empty.completed_vs_planned,
        load_trend: empty.load_trend,
        recovery_pace: empty.recovery_pace,
        improving: [],
        attention: empty.attention,
        next_week: [],
        source: 'deterministic',
      });
      return reply({ success: true, cached: false, synthesis: record });
    }

    const claim = await claimAiAllowance(base44, {
      action: 'weekly_synthesis',
      athleteId,
      userId: user.id,
      requestKey: synthesisWeekKey(athleteId, window.start),
    });
    if (!claim.ok) {
      if (claim.duplicate) {
        return reply({ success: true, cached: true, pending: !stored, synthesis: stored });
      }
      return reply({ rateLimited: true });
    }

    let screened: any = null;
    try {
      const candidate = await base44.asServiceRole.integrations.Core.InvokeLLM({
        prompt: buildSynthesisPrompt(block),
        response_json_schema: SYNTHESIS_SCHEMA,
      });
      screened = screenSynthesis(candidate, block);
    } catch (error: any) {
      // The deterministic synthesis is a complete answer on its own.
      console.warn('weeklySynthesis model unavailable:', error?.status ?? error?.message ?? 'unknown');
    }

    const merged = mergeSynthesis(block, screened);
    const record = await persist({
      ...baseRecord,
      status: 'complete',
      headline: merged.headline,
      narrative: merged.narrative,
      completed_vs_planned: merged.completed_vs_planned,
      load_trend: merged.load_trend,
      recovery_pace: merged.recovery_pace,
      improving: merged.improving,
      attention: merged.attention,
      next_week: merged.next_week,
      source: merged.source,
    });

    return reply({ success: true, cached: false, synthesis: record });
  } catch (error: any) {
    console.error('weeklySynthesis failed:', error?.message ?? 'unknown');
    return reply({ error: 'Weekly synthesis unavailable' }, 503);
  }
}