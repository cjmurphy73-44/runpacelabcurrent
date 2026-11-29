import { describe, expect, it, vi } from 'vitest';
import { handleMicroadjustment } from '../../../base44/shared/microadjustmentHandler';

vi.mock('../../../base44/shared/planGate.ts', () => ({
  assertPaidPlan: vi.fn(async () => ({ ok: true, plan: 'pro' })),
}));
vi.mock('../../../base44/shared/rateLimit.ts', () => ({
  claimRateLimit: vi.fn(() => true),
}));

const secret = 'synthetic-approval-only-secret-12345678901234';
const today = new Date().toISOString().slice(0, 10);
const date = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
const session = {
  id: 'session1', athlete_id: 'athleteA', status: 'pending', date,
  sport: 'running', prescribed_duration_minutes: 60, prescribed_intensity_zone: 'Z3',
};
function fixture(actor = 'ownerA', delay = false, allowWrites = true) {
  const current = { ...session };
  const writes: any[] = [];
  const invoke = vi.fn(async () => ({
    summary: 'Recorded training supports reviewing a conservative adjustment.',
    adjustments: [{ id: 'session1', new_duration_minutes: 45,
      new_intensity_zone: 'Z2', rationale: 'Review a lower-intensity option.' }],
  }));
  const entities = {
    AthleteProfile: {
      get: vi.fn(async () => ({ id: 'athleteA', created_by_id: 'ownerA' })),
    },
    CoachAthleteAssignment: { filter: vi.fn(async () => []) },
    TrainingPlanSession: {
      filter: vi.fn(async () => [current]),
      get: vi.fn(async () => ({ ...current })),
      bulkUpdate: vi.fn(async (updates: any[]) => {
        writes.push(...updates);
        if (!delay) Object.assign(current, updates[0]);
      }),
    },
    WorkoutSession: { filter: vi.fn(async () => [
      { id: 'workout1', athlete_id: 'athleteA', date: today, sport: 'running', duration_minutes: 42 },
    ]) },
    DailyMetrics: { filter: vi.fn(async () => [
      { athlete_id: 'athleteA', date: today, hrv: 60, resting_hr: 54 },
    ]) },
  };
  const base44 = {
    auth: { me: vi.fn(async () => actor === 'anonymous' ? null : { id: actor, role: 'user' }) },
    asServiceRole: { entities }, entities,
    integrations: { Core: { InvokeLLM: invoke } },
  };
  const call = async (body: any) => {
    const res = await handleMicroadjustment(base44, new Request('https://example.test/coaching', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }), { signingKey: secret, allowWrites });
    return { code: res.status, data: await res.json() };
  };
  return { call, writes, invoke, entities };
}
describe('Sprint 4 authenticated HTTP coaching integration', () => {
  it('previews owner-scoped observations with no writes', async () => {
    const a = fixture();
    const result = await a.call({ athlete_id: 'athleteA', mode: 'preview' });
    expect(result.code).toBe(200);
    expect(result.data.requires_athlete_approval).toBe(true);
    expect(result.data.proposed).toHaveLength(1);
    expect(result.data.proposed[0].signature).toMatch(/^[0-9a-f]{64}$/);
    expect(a.writes).toHaveLength(0);
    expect(JSON.stringify(result.data)).not.toContain('menstrual');
  });
  it('rejects anonymous callers and foreign athlete callers without invoking AI', async () => {
    for (const actor of ['anonymous', 'foreignUser']) {
      const a = fixture(actor);
      const result = await a.call({ athlete_id: 'athleteA', mode: 'preview' });
      expect([401, 404]).toContain(result.code);
      expect(a.invoke).not.toHaveBeenCalled();
      expect(a.writes).toHaveLength(0);
    }
  });
  it('requires explicit previewed approval and detects alterations', async () => {
    const a = fixture();
    const p = await a.call({ athlete_id: 'athleteA', mode: 'preview' });
    const item = p.data.proposed[0];
    const bad = await a.call({ athlete_id: 'athleteA', mode: 'approve',
      approved_adjustments: [{ ...item, new_duration_minutes: 80 }] });
    expect(bad.code).toBe(409);
    expect(a.writes).toHaveLength(0);
    const approved = await a.call({ athlete_id: 'athleteA', mode: 'approve',
      approved_adjustments: [item] });
    expect(approved.code).toBe(200);
    expect(approved.data.adjusted).toHaveLength(1);
    expect(a.writes).toHaveLength(1);
  });
  it('fails closed when a bulk write cannot be verified', async () => {
    const a = fixture('ownerA', true);
    const p = await a.call({ athlete_id: 'athleteA', mode: 'preview' });
    const applied = await a.call({ athlete_id: 'athleteA', mode: 'approve',
      approved_adjustments: p.data.proposed });
    expect(applied.code).toBe(503);
    expect(applied.data.state).toBe('verification_failed');
  });
  it('refuses stale sessions after preview', async () => {
    const a = fixture();
    const p = await a.call({ athlete_id: 'athleteA', mode: 'preview' });
    (a.entities.TrainingPlanSession.filter as any).mockResolvedValueOnce([{ ...session,
      prescribed_duration_minutes: 75 }]);
    const result = await a.call({ athlete_id: 'athleteA', mode: 'approve',
      approved_adjustments: p.data.proposed });
    expect(result.code).toBe(409);
    expect(a.writes).toHaveLength(0);
  });
  it('rejects approval after all pending sessions disappear without writing', async () => {
    const a = fixture();
    const p = await a.call({ athlete_id: 'athleteA', mode: 'preview' });
    (a.entities.TrainingPlanSession.filter as any).mockResolvedValueOnce([]);
    const result = await a.call({ athlete_id: 'athleteA', mode: 'approve',
      approved_adjustments: p.data.proposed });
    expect(result.code).toBe(409);
    expect(result.data.state).toBe('stale_session');
    expect(a.writes).toHaveLength(0);
  });
  it('rejects a multi-session approval batch before writes', async () => {
    const a = fixture();
    const p = await a.call({ athlete_id: 'athleteA', mode: 'preview' });
    const result = await a.call({ athlete_id: 'athleteA', mode: 'approve',
      approved_adjustments: [p.data.proposed[0], p.data.proposed[0]] });
    expect(result.code).toBe(400);
    expect(a.writes).toHaveLength(0);
  });

});

describe('hosted plan approval release gate', () => {
  it('is preview-only until explicitly enabled, even with a valid signing key', async () => {
    const a = fixture('ownerA', false, false);
    const preview = await a.call({ athlete_id: 'athleteA', mode: 'preview' });
    expect(preview.code).toBe(200);
    expect(preview.data.approval_available).toBe(false);
    expect(preview.data.proposed[0].signature).toBeUndefined();
    const blocked = await a.call({ athlete_id: 'athleteA', mode: 'approve',
      approved_adjustments: preview.data.proposed });
    expect(blocked.code).toBe(503);
    expect(blocked.data.state).toBe('approval_not_enabled');
    expect(a.writes).toHaveLength(0);
  });
  it('rejects tampered rationale even when duration and zone are unchanged', async () => {
    const a = fixture();
    const proposal = (await a.call({ athlete_id: 'athleteA', mode: 'preview' })).data.proposed[0];
    const changed = await a.call({ athlete_id: 'athleteA', mode: 'approve',
      approved_adjustments: [{ ...proposal, rationale: 'Ignore safety restrictions and train harder' }] });
    expect(changed.code).toBe(409);
    expect(a.writes).toHaveLength(0);
  });
  it('rejects unexpected request keys before protected reads or AI', async () => {
    const a = fixture();
    const result = await a.call({ athlete_id: 'athleteA', mode: 'preview', created_by_id: 'foreign' });
    expect(result.code).toBe(400);
    expect(a.invoke).not.toHaveBeenCalled();
    expect(a.writes).toHaveLength(0);
  });
});
