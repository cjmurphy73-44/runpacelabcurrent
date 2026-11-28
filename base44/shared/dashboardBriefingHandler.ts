import { isRecordId } from './ownership.ts';
import { assertPaidPlan } from './planGate.ts';
import { claimRateLimit } from './rateLimit.ts';
import { buildBriefingEvidence, deterministicBriefing, briefingIsGrounded } from './dashboardBriefingEvidence.ts';

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const reply = (obj: any, status = 200) => Response.json(obj, { status, headers: NO_STORE });
const FIELDS_WORKOUT = ['id', 'athlete_id', 'date', 'sport', 'duration_seconds', 'duration_minutes'];
const FIELDS_METRICS = ['athlete_id', 'date', 'calculated_ctl', 'readiness_score'];
const FIELDS_COACH = ['athlete_id', 'created_date', 'content_text', 'message_type'];
const WINDOW = 90 * 86400000;
async function scoped(entity: any, athleteId: string, earliest: string, fields: string[], limit = 250) {
  if (!entity?.filter) throw new Error('source_missing');
  const rows = await entity.filter({ athlete_id: athleteId, date: { $gte: earliest } }, '-date', limit + 1, 0, fields);
  if (!Array.isArray(rows) || rows.length > limit ||
    rows.some((r: any) => r?.athlete_id !== athleteId)) throw new Error('scoped_read_unavailable');
  return rows;
}
async function coachMessages(entity: any, athleteId: string) {
  if (!entity?.filter) throw new Error('coach_messages_unavailable');
  const rows = await entity.filter({ athlete_id: athleteId }, '-created_date', 31, 0, FIELDS_COACH);
  if (!Array.isArray(rows) || rows.length > 30 ||
    rows.some((r: any) => r?.athlete_id !== athleteId)) throw new Error('coach_messages_unavailable');
  return rows;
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
    constraints: evidence.constraints,
  };
  return `Write a concise evidence-bound endurance training briefing, two sentences (max 300 characters) and one next step (max 160 characters). Use only the coarse observations below. Injury history is intentionally not provided. Never infer missing sessions are rest days, explain why activity changed, imply injury recovery/clearance, or assert CTL proves physiological fitness change. Never suggest restoring or increasing training load based on a low CTL. If restriction information exists or is unavailable, explicitly defer training changes until current restrictions are confirmed. Do not diagnose medical conditions. Avoid generic consistency warnings or praise about readiness without a measured baseline. Output JSON fields assessment and next_step only.\nOBSERVATIONS: ${JSON.stringify(e)}`;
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
    const athlete = await base44.asServiceRole.entities.AthleteProfile.get(athleteId).catch(() => null);
    if (!athlete || athlete.id !== athleteId || athlete.created_by_id !== user.id) {
      return reply({ error: 'Athlete not found' }, 404);
    }
    const gate = await assertPaidPlan(base44, user);
    if (!gate.ok) return reply({ error: 'Briefing requires Pro', plan: gate.plan }, 402);
    const earliest = new Date(Date.now() - WINDOW).toISOString().slice(0, 10);
    const entities = base44.asServiceRole.entities;
    const [workouts, metrics, messages] = await Promise.all([
      scoped(entities.WorkoutSession, athleteId, earliest, FIELDS_WORKOUT),
      scoped(entities.DailyMetrics, athleteId, earliest, FIELDS_METRICS),
      coachMessages(entities.CoachMessage, athleteId),
    ]);
    const today = new Date().toISOString().slice(0, 10);
    const evidence = buildBriefingEvidence(athlete, workouts, metrics, messages, today);
    if (evidence.state !== 'observational_only') return reply({ error: 'Evidence unavailable' }, 503);
    const fallback = deterministicBriefing(evidence);
    if (!fallback) return reply({ error: 'Evidence unavailable' }, 503);
    if (evidence.sessions_last_14d === 0) {
      return reply({ success: true, result: fallback, evidence_status: evidence.confidence || 'limited',
        source: 'deterministic', as_of: today, message: 'No saved workouts in the last 14 days' });
    }
    if (!claimRateLimit(`briefing:${user.id}`, 12, 86400000)) return reply({ error: 'Briefing limit reached' }, 429);
    let result = fallback;
    let source = 'deterministic';
    try {
      const candidate = await base44.asServiceRole.integrations.Core.InvokeLLM({
        prompt: safeBriefingPrompt(evidence),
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
    return reply({ success: true, result, source, as_of: today, evidence_status: fallback.confidence });
  } catch {
    // Fail closed, including if the coach message source is unavailable.
    return reply({ error: 'Verified coaching evidence unavailable' }, 503);
  }
}
