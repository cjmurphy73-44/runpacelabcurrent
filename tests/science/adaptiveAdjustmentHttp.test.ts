import { describe, expect, it, vi } from 'vitest';
import { handleMicroadjustment } from '../../base44/shared/microadjustmentHandler.ts';

vi.mock('../../base44/shared/planGate.ts', () => ({
  assertPaidPlan: vi.fn(async () => ({ ok: true, plan: 'pro' })),
}));

vi.mock('../../base44/shared/resolveAthleteIntelligenceOwner.ts', () => ({
  resolveAthleteIntelligenceOwner: vi.fn(async () => ({
    id: 'athleteA',
    training_tier_preference: 'moderate',
  })),
}));

// The evidence engine has its own acceptance suite. This test isolates the
// adaptation branch of the shared approval path.
vi.mock('../../base44/shared/coachingEvidence.ts', () => ({
  buildCoachingEvidence: vi.fn(() => ({ state: 'observational_only', confidence: 'limited' })),
}));

const today = new Date().toISOString().slice(0, 10);
const shift = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const pendingRows = [
  {
    id: 'p1',
    athlete_id: 'athleteA',
    date: shift(1),
    sport: 'running',
    prescribed_duration_minutes: 60,
    prescribed_intensity_zone: 'threshold',
    status: 'pending',
  },
  {
    id: 'p2',
    athlete_id: 'athleteA',
    date: shift(2),
    sport: 'running',
    prescribed_duration_minutes: 50,
    prescribed_intensity_zone: 'easy',
    status: 'pending',
  },
];

const workoutRows = [
  ...Array.from({ length: 4 }, (_, week) =>
    Array.from({ length: 3 }, (_, day) => ({
      id: `w-${week}-${day}`,
      athlete_id: 'athleteA',
      date: shift(-(week * 7 + day + 1)),
      sport: 'running',
      duration_minutes: 45,
      session_trimp: week < 2 ? 90 : 45,
      load_source: 'summary',
    })),
  ).flat(),
];

const recoveryRows = [
  ...Array.from({ length: 10 }, (_, index) => ({
    athlete_id: 'athleteA',
    date: shift(-(index + 1)),
    readiness_score: 48,
    calculated_ctl: 40,
    calculated_atl: 55,
    calculated_tsb: -15,
  })),
  ...Array.from({ length: 10 }, (_, index) => ({
    athlete_id: 'athleteA',
    date: shift(-(index + 15)),
    readiness_score: 62,
    calculated_ctl: 42,
    calculated_atl: 40,
    calculated_tsb: 2,
  })),
];

const planHistory = [
  ...pendingRows,
  { id: 'done-1', athlete_id: 'athleteA', date: shift(-3), sport: 'running', prescribed_duration_minutes: 40, prescribed_intensity_zone: 'easy', status: 'completed' },
  { id: 'done-2', athlete_id: 'athleteA', date: shift(-10), sport: 'running', prescribed_duration_minutes: 60, prescribed_intensity_zone: 'threshold', status: 'completed' },
];

function fixture() {
  const calls = { llm: 0 };
  const paged = (rows: any[]) => vi.fn(async (_scope: any, _sort: any, limit = 250, offset = 0) =>
    rows.slice(offset, offset + limit),
  );
  const entities: any = {
    WorkoutSession: { filter: paged(workoutRows) },
    DailyMetrics: { filter: paged(recoveryRows) },
    TrainingPlanSession: {
      filter: vi.fn(async (scope: any, _sort: any, limit = 250, offset = 0) => {
        if (scope?.status === 'pending') return pendingRows;
        return planHistory.slice(offset, offset + limit);
      }),
    },
  };
  const base44 = {
    auth: { me: vi.fn(async () => ({ id: 'ownerA', role: 'user' })) },
    integrations: {
      Core: {
        InvokeLLM: vi.fn(async () => {
          calls.llm += 1;
          return { adjustments: [], summary: 'model path' };
        }),
      },
    },
    asServiceRole: { entities },
  };
  const run = async (payload: any) => {
    const res = await handleMicroadjustment(
      base44,
      new Request('https://test.example/requestMicroadjustment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      { allowWrites: false },
    );
    return { status: res.status, json: await res.json() };
  };
  return { run, calls };
}

describe('Adaptation proposals through the shared approval path', () => {
  it('builds a deterministic proposal without spending a model call', async () => {
    const t = fixture();
    const result = await t.run({ athlete_id: 'athleteA', mode: 'preview', source: 'adaptation' });
    expect(result.status).toBe(200);
    expect(t.calls.llm).toBe(0);
    expect(result.json.mode).toBe('preview');
    expect(result.json.adaptation.decision).toBe('reduce');
    expect(result.json.proposed).toHaveLength(1);
  });

  it('carries the full explanation with the change', async () => {
    const t = fixture();
    const result = await t.run({ athlete_id: 'athleteA', mode: 'preview', source: 'adaptation' });
    const proposal = result.json.proposed[0];
    expect(proposal.id).toBe('p1');
    expect(proposal.change_kind).toBe('reduce');
    expect(proposal.original.duration_minutes).toBe(60);
    expect(proposal.proposed_change.duration_minutes).toBe(48);
    expect(proposal.reason).toBeTruthy();
    expect(proposal.expected_benefit).toBeTruthy();
    expect(proposal.trade_offs.length).toBeGreaterThan(0);
    expect(proposal.limitations.length).toBeGreaterThan(0);
    expect(proposal.confidence).toBeTruthy();
  });

  it('keeps the canonical approval fields intact for signing', async () => {
    const t = fixture();
    const result = await t.run({ athlete_id: 'athleteA', mode: 'preview', source: 'adaptation' });
    const proposal = result.json.proposed[0];
    expect(proposal.expected_date).toBe(shift(1));
    expect(proposal.expected_duration_minutes).toBe(60);
    expect(proposal.expected_intensity_zone).toBe('threshold');
    expect(proposal.new_duration_minutes).toBe(48);
    expect(proposal.new_intensity_zone).toBe('tempo');
    expect(proposal.rationale).toBe(proposal.reason);
  });

  it('does not enable writes, and never approves through the preview', async () => {
    const t = fixture();
    const result = await t.run({ athlete_id: 'athleteA', mode: 'preview', source: 'adaptation' });
    expect(result.json.approval_available).toBe(false);
    const rejected = await t.run({ athlete_id: 'athleteA', mode: 'approve', source: 'adaptation' });
    expect(rejected.status).toBe(400);
  });

  it('rejects an unknown source instead of silently using the model', async () => {
    const t = fixture();
    const result = await t.run({ athlete_id: 'athleteA', mode: 'preview', source: 'browser' });
    expect(result.status).toBe(400);
    expect(t.calls.llm).toBe(0);
  });

  it('leaves the default model path untouched', async () => {
    const t = fixture();
    const result = await t.run({ athlete_id: 'athleteA', mode: 'preview' });
    expect(result.status).toBe(200);
    expect(t.calls.llm).toBe(1);
    expect(result.json.adaptation).toBeNull();
  });
});