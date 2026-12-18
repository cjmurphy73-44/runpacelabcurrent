// base44/shared/aiQuota.ts
// Pure quota and idempotency rules for AI model spend. Deliberately free of SDK
// calls so the decision logic is unit-testable; base44/shared/aiGuard.ts owns the
// durable ledger and calls evaluateQuota() here.
//
// Every limit is per ATHLETE, not per user: a coach with a roster of ten athletes
// gets ten athletes' worth of budget, and one athlete cannot be pushed past their
// cap by switching accounts that share access to the profile.

export type AiAction =
  | 'generate_race_strategy'
  | 'request_microadjustment'
  | 'synthesize_exceptions'
  | 'auto_replan'
  | 'parse_workout_screenshot'
  | 'parse_recovery_screenshot'
  | 'ai_deep_dive'
  | 'coach_briefing'
  | 'generate_training_plan'
  | 'post_workout_evaluation'
  | 'weekly_synthesis';

export interface AiQuotaRule {
  /** Slots allowed inside windowMs. */
  max: number;
  /** Rolling window the cap applies to. */
  windowMs: number;
  /**
   * How long a request_key stays "already handled". When omitted the whole window
   * is used, which is what a genuinely repeatable action wants.
   */
  dedupeWindowMs?: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const AI_QUOTA_RULES: Record<AiAction, AiQuotaRule> = {
  // Interactive planning calls. Dedupe collapses a double-submit or a double-click
  // that would otherwise run the same expensive prompt twice.
  generate_race_strategy: { max: 10, windowMs: HOUR, dedupeWindowMs: MINUTE },
  request_microadjustment: { max: 10, windowMs: HOUR, dedupeWindowMs: 10 * MINUTE },
  synthesize_exceptions: { max: 20, windowMs: DAY, dedupeWindowMs: 30 * MINUTE },
  // A deviation is identified by plan session + status, so the same deviation can
  // never be re-planned twice in a day even if the trigger fires repeatedly.
  auto_replan: { max: 10, windowMs: HOUR, dedupeWindowMs: DAY },
  // Screenshot OCR is cheap per call but easy to loop, so it gets a generous daily
  // cap rather than a per-minute one that would interrupt a bulk import.
  parse_workout_screenshot: { max: 60, windowMs: DAY },
  parse_recovery_screenshot: { max: 60, windowMs: DAY },
  ai_deep_dive: { max: 20, windowMs: DAY, dedupeWindowMs: MINUTE },
  coach_briefing: { max: 12, windowMs: DAY, dedupeWindowMs: MINUTE },
  generate_training_plan: { max: 5, windowMs: DAY },
  post_workout_evaluation: { max: 8, windowMs: 10 * MINUTE },
  // One synthesis per athlete-week is cached on the record itself, so the cap only
  // bounds genuine rebuilds of the current or a past week.
  weekly_synthesis: { max: 6, windowMs: DAY, dedupeWindowMs: 10 * MINUTE },
};

export const AI_ACTION_VALUES = Object.keys(AI_QUOTA_RULES) as AiAction[];

export interface AiLedgerEvent {
  occurred_at?: string | null;
  request_key?: string | null;
}

export type AiDenyReason = 'duplicate' | 'rate_limited' | 'unknown_action' | 'missing_athlete';

export interface QuotaDecision {
  ok: boolean;
  duplicate: boolean;
  used: number;
  max: number;
  reason: AiDenyReason | null;
  /** Ledger row created for this claim, so a caller can cache its result on it. */
  eventId?: string | null;
}

/** True when occurredAt falls inside the rolling window ending at now. */
export function isInsideWindow(occurredAt: string | null | undefined, now: number, windowMs: number): boolean {
  const t = Date.parse(occurredAt ?? '');
  if (!Number.isFinite(t)) return false;
  const age = now - t;
  return age >= 0 && age < windowMs;
}

/**
 * Decide whether a request may spend a slot.
 *
 * `duplicate` is reported separately from `ok`: a duplicate is allowed through the
 * quota check but the caller must NOT call the model again, it should report that
 * the work was already done. That distinction is what stops a retried or
 * double-submitted request from paying for a second generation.
 */
export function evaluateQuota(input: {
  events?: AiLedgerEvent[] | null;
  now: number;
  rule: AiQuotaRule;
  requestKey?: string | null;
}): QuotaDecision {
  const { events, now, rule, requestKey } = input;
  const list = Array.isArray(events) ? events : [];
  const used = list.filter((e) => isInsideWindow(e?.occurred_at, now, rule.windowMs)).length;

  if (requestKey) {
    const dedupeWindow = rule.dedupeWindowMs ?? rule.windowMs;
    const already = list.some(
      (e) => e?.request_key === requestKey && isInsideWindow(e?.occurred_at, now, dedupeWindow),
    );
    if (already) {
      return { ok: true, duplicate: true, used, max: rule.max, reason: 'duplicate' };
    }
  }

  if (used >= rule.max) {
    return { ok: false, duplicate: false, used, max: rule.max, reason: 'rate_limited' };
  }

  return { ok: true, duplicate: false, used, max: rule.max, reason: null };
}