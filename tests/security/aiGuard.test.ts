import { describe, expect, it } from 'vitest';
import { claimAiAllowance } from '../../base44/shared/aiGuard';
import { AI_QUOTA_RULES, evaluateQuota, isInsideWindow } from '../../base44/shared/aiQuota';

const NOW = Date.parse('2026-11-27T08:00:00.000Z');
const rule = { max: 2, windowMs: 60_000, dedupeWindowMs: 30_000 };

/** Minimal in-memory stand-in for the AiUsageEvent entity. */
function ledger(seed: any[] = []) {
  const rows = [...seed];
  return {
    rows,
    asServiceRole: {
      entities: {
        AiUsageEvent: {
          async filter(query: any) {
            return rows.filter((r) => r.athlete_id === query.athlete_id && r.action === query.action);
          },
          async create(data: any) {
            rows.push(data);
            return data;
          },
        },
      },
    },
  };
}

const event = (athlete_id: string, action: string, occurred_at: string, request_key?: string) => ({
  athlete_id,
  action,
  occurred_at,
  ...(request_key ? { request_key } : {}),
});

describe('AI spend guard: quota decisions', () => {
  it('ignores events outside the rolling window', () => {
    expect(isInsideWindow('2026-11-27T07:59:30.000Z', NOW, 60_000)).toBe(true);
    expect(isInsideWindow('2026-11-27T07:58:30.000Z', NOW, 60_000)).toBe(false);
    expect(isInsideWindow('2026-11-27T07:57:00.000Z', NOW, 60_000)).toBe(false);
    expect(isInsideWindow(undefined, NOW, 60_000)).toBe(false);
  });

  it('allows a request while the athlete is under the cap', () => {
    const decision = evaluateQuota({ events: [event('a', 'x', '2026-11-27T07:59:30.000Z')], now: NOW, rule });
    expect(decision).toMatchObject({ ok: true, duplicate: false, used: 1, reason: null });
  });

  it('denies once the athlete has used every slot', () => {
    const events = [
      event('a', 'x', '2026-11-27T07:59:30.000Z'),
      event('a', 'x', '2026-11-27T07:59:45.000Z'),
    ];
    expect(evaluateQuota({ events, now: NOW, rule })).toMatchObject({ ok: false, reason: 'rate_limited' });
  });

  it('reports a repeated request key as duplicate rather than spending another slot', () => {
    const events = [event('a', 'x', '2026-11-27T07:59:50.000Z', 'same-work')];
    const decision = evaluateQuota({ events, now: NOW, rule, requestKey: 'same-work' });
    expect(decision).toMatchObject({ ok: true, duplicate: true, reason: 'duplicate' });
  });

  it('lets the same request key through again after its dedupe window closes', () => {
    const events = [event('a', 'x', '2026-11-27T07:59:00.000Z', 'same-work')];
    expect(evaluateQuota({ events, now: NOW, rule, requestKey: 'same-work' }).duplicate).toBe(false);
  });

  it('keeps every AI action on an explicit, finite cap', () => {
    for (const [action, value] of Object.entries(AI_QUOTA_RULES)) {
      expect(value.max, action).toBeGreaterThan(0);
      expect(Number.isFinite(value.max), action).toBe(true);
      expect(value.windowMs, action).toBeGreaterThan(0);
    }
  });
});

describe('AI spend guard: durable ledger', () => {
  it('refuses a call that has no athlete to bill', async () => {
    const base44 = ledger();
    const decision = await claimAiAllowance(base44, {
      action: 'generate_race_strategy',
      athleteId: null,
      userId: 'user-1',
    });
    expect(decision).toMatchObject({ ok: false, reason: 'missing_athlete' });
    expect(base44.rows).toHaveLength(0);
  });

  it('refuses an unknown action instead of letting it through unmetered', async () => {
    const base44 = ledger();
    expect(await claimAiAllowance(base44, { action: 'not_a_real_action', athleteId: 'a' }))
      .toMatchObject({ ok: false, reason: 'unknown_action' });
  });

  it('records the slot before the caller is allowed to run the model', async () => {
    const base44 = ledger();
    const decision = await claimAiAllowance(base44, {
      action: 'parse_recovery_screenshot',
      athleteId: 'athlete-1',
      userId: 'user-1',
    });
    expect(decision.ok).toBe(true);
    expect(base44.rows).toHaveLength(1);
    expect(base44.rows[0]).toMatchObject({ athlete_id: 'athlete-1', action: 'parse_recovery_screenshot' });
  });

  it('exhausts one athlete without touching another athlete budget', async () => {
    const max = AI_QUOTA_RULES.parse_recovery_screenshot.max;
    const used = Array.from({ length: max }, () =>
      event('athlete-1', 'parse_recovery_screenshot', new Date().toISOString()));
    const base44 = ledger(used);

    const blocked = await claimAiAllowance(base44, { action: 'parse_recovery_screenshot', athleteId: 'athlete-1' });
    expect(blocked).toMatchObject({ ok: false, reason: 'rate_limited' });

    const other = await claimAiAllowance(base44, { action: 'parse_recovery_screenshot', athleteId: 'athlete-2' });
    expect(other.ok).toBe(true);
  });

  it('treats a retried request key as already done and writes no second slot', async () => {
    const base44 = ledger();
    const input = {
      action: 'auto_replan' as const,
      athleteId: 'athlete-1',
      userId: 'user-1',
      requestKey: 'auto-replan:session-9:skipped',
    };
    expect((await claimAiAllowance(base44, input)).duplicate).toBe(false);
    const retry = await claimAiAllowance(base44, input);
    expect(retry).toMatchObject({ ok: true, duplicate: true, reason: 'duplicate' });
    expect(base44.rows).toHaveLength(1);
  });
});