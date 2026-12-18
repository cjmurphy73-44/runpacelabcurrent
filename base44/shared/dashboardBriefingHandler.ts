import { isRecordId } from './ownership.ts';
import { assertPaidPlan } from './planGate.ts';
import { claimAiAllowance } from './aiGuard.ts';
import { resolveAthleteIntelligenceOwner } from './resolveAthleteIntelligenceOwner.ts';
import { athleteRowsFromResponse, readScopedAthleteRows } from './readScopedAthleteRows.ts';
import { buildBriefingEvidence, deterministicBriefing, briefingIsGrounded } from './dashboardBriefingEvidence.ts';
import { weekStartOf } from './weeklySynthesis.ts';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const reply = (obj: any, status = 200) => Response.json(obj, { status, headers: NO_STORE });
const FIELDS_WORKOUT = ['id', 'athlete_id', 'date', 'sport', 'duration_seconds', 'duration_minutes'];
const FIELDS_METRICS = ['athlete_id', 'date', 'calculated_ctl', 'readiness_score'];
const FIELDS_COACH = ['athlete_id', 'created_date', 'content_text', 'message_type'];
async function coachMessages(entity: any, athleteId: string) {
  if (!entity?.filter) throw new Error('coach_messages_unavailable');
  const rows = athleteRowsFromResponse(await entity.filter({ athlete_id: athleteId }, '-created_date', 31, 0, FIELDS_COACH));
  if (!Array.isArray(rows) || rows.length > 30 ||
    rows.some((r: any) => r?.athlete_id !== athleteId)) throw new Error('coach_messages_unavailable');
  return rows;
}

function firstRow(response: any) {
  if (Array.isArray(response)) return response[0] ?? null;
  if (Array.isArray(response?.data)) return response.data[0] ?? null;
  return null;
}

/**
 * The stored weekly synthesis for the current week, reduced to its sentences.
 * A missing entity or a failed read yields null, never a fabricated week.
 */
async function latestWeekly(entities: any, athleteId: string, today: string) {
  if (!entities?.WeeklySynthesis?.filter) return null;
  const row = firstRow(
    await entities.WeeklySynthesis.filter(
      { athlete_id: athleteId, week_start: weekStartOf(today) },
      '-created_date',
      1,
    ).catch(() => null),
  );
  if (!row || row.status === 'pending') return null;
  const text = (value: unknown, limit = 300) => (typeof value === 'string' ? value.slice(0, limit) : '');
  return {
    available: true,
    week_start: typeof row.week_start === 'string' ? row.week_start : null,
    headline: text(row.headline, 240),
    completed_vs_planned: text(row.completed_vs_planned),
    load_trend: text(row.load_trend),
    recovery_pace: text(row.recovery_pace),
    next_week: Array.isArray(row.next_week)
      ? row.next_week.map((step: any) => step?.action).filter((value: any) => typeof value === 'string').slice(0, 2)
      : [],
    gaps: Array.isArray(row.evidence_gaps)
      ? row.evidence_gaps.filter((gap: any) => typeof gap === 'string').slice(0, 3)
      : [],
  };
}

/** The stored multi-week adaptation record, reduced to its verdict and signals. */
async function latestAdaptation(entities: any, athleteId: string) {
  if (!entities?.AthleteAdaptation?.filter) return null;
  const row = firstRow(
    await entities.AthleteAdaptation.filter({ athlete_id: athleteId }, '-generated_at', 1).catch(() => null),
  );
  if (!row || typeof row.state !== 'string') return null;
  const texts = (list: any) =>
    Array.isArray(list)
      ? list.map((item: any) => item?.text).filter((value: any) => typeof value === 'string').slice(0, 3)
      : [];
  return {
    available: true,
    state: row.state,
    confidence: typeof row.confidence === 'string' ? row.confidence : 'low',
    explanation: typeof row.explanation === 'string' ? row.explanation.slice(0, 300) : '',
    performance_available: row.performance?.available === true,
    performance_delta_pct: typeof row.performance?.ef_delta_pct === 'number' ? row.performance.ef_delta_pct : null,
    recovery_pace: typeof row.recovery?.pace === 'string' ? row.recovery.pace : 'unknown',
    load_delta_pct: typeof row.load_state?.delta_pct === 'number' ? row.load_state.delta_pct : null,
    atl_ctl_ratio: typeof row.load_state?.atl_ctl_ratio === 'number' ? row.load_state.atl_ctl_ratio : null,
    working: texts(row.working),
    not_working: texts(row.not_working),
  };
}

// Only a finite list of derived numeric and categorical observations is allowed
// in the AI prompt. No raw workouts, health notes, conversation text or IDs.
export function safeBriefingPrompt(evidence: any) {
  const e = {
    as_of: evidence.as_of,
    last_7d: evidence.last_7d,
    previous_7d: evidence.previous_7d,
    volume_comparison: evidence.volume_comparison,
    sports: evidence.sports,
    modelled_ctl: evidence.modelled_ctl,
    readiness_value: evidence.readiness_value,
    injury_context: evidence.injury_context,
    weekly_synthesis: evidence.weekly,
    adaptation: evidence.adaptation,
    constraints: evidence.constraints,
  };
  return `Write a concise evidence-bound endurance training briefing, two sentences (max 300 characters) and one next step (max 160 characters). Use only the coarse observations below. Injury history is intentionally not provided. Never infer missing sessions are rest days, explain why activity changed, imply injury recovery/clearance, or assert CTL proves physiological fitness change. Never suggest restoring or increasing training load based on a low CTL. If restriction information exists or is unavailable, explicitly defer training changes until current restrictions are confirmed. Do not diagnose medical conditions. Avoid generic consistency warnings or praise about readiness without a measured baseline. The weekly synthesis is the authoritative statement of this week: do not restate its numbers differently. The adaptation summary is authoritative for the multi-week direction: never call training progressing when its state is uncertain or detraining, never call it detraining when the state is not detraining, and never present modelled load as measured performance. Cover what happened this week, what changed over recent weeks, whether training is producing the expected response, what deserves attention, and one next step. Output JSON fields assessment and next_step only.\nOBSERVATIONS: ${JSON.stringify(e)}`;
}

export async function handleCoachBriefing(base44: any, req: Request) {
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const user = await base44.auth.me().catch(() => null);
  if (!user?.id) return reply({ error: 'Unauthorized' }, 401);
  const body = await req.json().catch(() => null);
  const athleteId = body?.athlete_id;
  if (!isRecordId(athleteId)) return reply({ error: 'Invalid athlete' }, 400);
  // Do not accept browser-supplied prompt, schema, injury status or recovery.
  if (body && Object.keys(body).some(k => k !== 'athlete_id')) {
    return reply({ error: 'Only athlete_id is accepted' }, 400);
  }
  try {
    const athlete = await resolveAthleteIntelligenceOwner(base44, user, athleteId);
    if (!athlete) {
      return reply({ error: 'Athlete not found' }, 404);
    }
    const gate = await assertPaidPlan(base44, user);
    if (!gate.ok) return reply({ error: 'Briefing requires Pro', plan: gate.plan }, 402);
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const earliest = new Date(now - 13 * 86_400_000).toISOString().slice(0, 10);
    const recoveryEarliest = new Date(now - 86_400_000).toISOString().slice(0, 10);
    const entities = base44.asServiceRole.entities;
    const [workouts, metrics, messages, weeklyRow, adaptationRow] = await Promise.all([
      readScopedAthleteRows(entities.WorkoutSession, athleteId, earliest, FIELDS_WORKOUT, 1000, today),
      readScopedAthleteRows(entities.DailyMetrics, athleteId, recoveryEarliest, FIELDS_METRICS, 250, today, false),
      coachMessages(entities.CoachMessage, athleteId),
      latestWeekly(entities, athleteId, today),
      latestAdaptation(entities, athleteId),
    ]);
    const evidence = buildBriefingEvidence(athlete, workouts, metrics, messages, today, {
      weekly: weeklyRow,
      adaptation: adaptationRow,
    });
    if (evidence.state !== 'observational_only') return reply({ error: 'Evidence unavailable' }, 503);
    const fallback = deterministicBriefing(evidence);
    if (!fallback) return reply({ error: 'Evidence unavailable' }, 503);
    if (evidence.sessions_last_14d === 0) {
      return reply({ success: true, result: fallback, evidence_status: fallback.confidence,
        source: 'deterministic', as_of: today, generated_at: new Date().toISOString(),
        weekly_source: weeklyRow ? 'stored_synthesis' : 'derived',
        adaptation_state: adaptationRow?.state ?? null,
        message: 'No saved workouts in the last 14 days' });
    }
    let result = fallback;
    let source = 'deterministic';
    try {
      const prompt = safeBriefingPrompt(evidence);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(prompt));
      const requestKey = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      const claim = await claimAiAllowance(base44, {
        action: 'coach_briefing', athleteId, userId: user.id, requestKey,
      });
      if (!claim.ok || claim.duplicate || !claim.eventId) throw new Error('briefing_ai_unavailable');
      const candidate = await base44.asServiceRole.integrations.Core.InvokeLLM({
        prompt,
        response_json_schema: { type: 'object', properties: {
          assessment: { type: 'string' }, next_step: { type: 'string' },
        }, required: ['assessment', 'next_step'] },
      });
      if (briefingIsGrounded(candidate, evidence)) {
        result = { ...fallback, assessment: candidate.assessment, next_step: candidate.next_step };
        source = 'llm_screened';
      }
    } catch {
      // Privacy-safe, evidence-bound deterministic fallback remains available.
    }
    return reply({ success: true, result, source, as_of: today, generated_at: new Date().toISOString(),
      evidence_status: fallback.confidence,
      weekly_source: weeklyRow ? 'stored_synthesis' : 'derived',
      adaptation_state: adaptationRow?.state ?? null });
  } catch {
    // Fail closed, including if the coach message source is unavailable.
    return reply({ error: 'Verified coaching evidence unavailable' }, 503);
  }
}