// base44/shared/aiGuard.ts
// Durable per-athlete spend guard for every AI model call. Replaces the old
// per-worker in-memory limiter on the AI paths: the ledger row is written before
// the model is invoked. A committed claim is visible across workers. The
// read and create are separate, so simultaneous requests can still race.
//
//   const allowance = await claimAiAllowance(base44, {
//     action: 'generate_race_strategy', athleteId, userId, requestKey,
//   });
//   if (!allowance.ok) return 429;
//   if (allowance.duplicate) return already-done response; // do NOT call the model
//   await base44.asServiceRole.integrations.Core.InvokeLLM(...);

import { athleteRowsFromResponse } from './readScopedAthleteRows.ts';
import { AI_QUOTA_RULES, evaluateQuota, type AiAction, type QuotaDecision } from './aiQuota.ts';

export interface AiAllowanceInput {
  action: AiAction | string;
  athleteId: string | null | undefined;
  userId?: string | null;
  requestKey?: string | null;
}

/**
 * Claims one slot for `action` against the athlete's durable ledger.
 *
 * Fails closed: if the ledger cannot be read or written the caller must not run
 * the model, because an unrecorded call is spend nobody can account for.
 */
export async function claimAiAllowance(base44: any, input: AiAllowanceInput): Promise<QuotaDecision> {
  const { action, athleteId, userId = null, requestKey = null } = input;
  const rule = AI_QUOTA_RULES[action as AiAction];
  if (!rule) {
    return { ok: false, duplicate: false, used: 0, max: 0, reason: 'unknown_action' };
  }
  if (!athleteId || typeof athleteId !== 'string') {
    return { ok: false, duplicate: false, used: 0, max: rule.max, reason: 'missing_athlete' };
  }

  const lookbackMs = Math.max(rule.windowMs, rule.dedupeWindowMs ?? 0);
  const since = new Date(Date.now() - lookbackMs).toISOString();
  const response = await base44.asServiceRole.entities.AiUsageEvent.filter(
    { athlete_id: athleteId, action, occurred_at: { $gte: since } },
    '-occurred_at',
    200,
  );

  const events = athleteRowsFromResponse(response);
  if (!events) throw new Error('ai_usage_ledger_unavailable');
  const decision = evaluateQuota({ events, now: Date.now(), rule, requestKey });
  if (!decision.ok || decision.duplicate) return decision;

  const created = await base44.asServiceRole.entities.AiUsageEvent.create({
    athlete_id: athleteId,
    ...(userId ? { user_id: userId } : {}),
    action,
    ...(requestKey ? { request_key: requestKey } : {}),
    occurred_at: new Date().toISOString(),
  });

  // The ledger row id is returned so a caller can cache its result on the slot and
  // replay it for free when the same request repeats inside the dedupe window.
  return { ...decision, eventId: created?.id ?? null };
}

/** True when the decision means "this exact work already happened, do not re-run it". */
export function isDuplicateDecision(decision: QuotaDecision | null | undefined): boolean {
  return Boolean(decision?.ok && decision?.duplicate);
}