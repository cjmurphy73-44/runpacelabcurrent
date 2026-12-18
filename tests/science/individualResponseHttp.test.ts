import { describe, expect, it, vi } from 'vitest';
import { handleIndividualResponse } from '../../base44/shared/individualResponseHandler.ts';
import { assertPaidPlan } from '../../base44/shared/planGate.ts';
import { resolveAthleteIntelligenceOwner } from '../../base44/shared/resolveAthleteIntelligenceOwner.ts';
import { addDays } from '../../base44/shared/weeklySynthesis.ts';

vi.mock('../../base44/shared/planGate.ts', () => ({
  assertPaidPlan: vi.fn(async () => ({ ok: true, plan: 'pro' })),
}));

vi.mock('../../base44/shared/resolveAthleteIntelligenceOwner.ts', () => ({
  resolveAthleteIntelligenceOwner: vi.fn(async (_base44: any, _user: any, athleteId: string) =>
    athleteId === 'athleteA'
      ? { id: 'athleteA', ctl_time_constant_days: 42, atl_time_constant_days: 7 }
      : null,
  ),
}));

const today = new Date().toISOString().slice(0, 10);

function lcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function gauss(rand: () => number) {
  const u = Math.max(rand(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

function history() {
  const rand = lcg(41);
  const sessions: any[] = [];
  const metrics: any[] = [];
  const first = addDays(today, -118);
  for (let index = 0; index < 60; index += 1) {
    const date = addDays(first, index * 2);
    const ctl = 30 + index * 0.5 + 7 * Math.sin(index / 4) + 3.85 * Math.sin(index / 1.7);
    const tsb = -6 + (index % 5) * 2 - 4;
    const ef = Math.exp(Math.log(0.0185) + 0.004 * ctl + 0.012 * gauss(rand));
    const speed = ef * 150;
    sessions.push({
      id: `w${index}`,
      athlete_id: 'athleteA',
      date,
      sport: 'running',
      duration_minutes: 60,
      distance_km: (speed * 3600) / 1000,
      avg_hr: 150,
      load_source: 'stream',
      load_coverage_pct: 95,
      session_trimp: 100,
    });
    metrics.push({
      athlete_id: 'athleteA',
      date,
      readiness_score: 65,
      calculated_ctl: ctl,
      calculated_atl: ctl - tsb,
      calculated_tsb: tsb,
    });
  }
  return { sessions, metrics };
}

const planRows = [
  { id: 'p1', athlete_id: 'athleteA', date: addDays(today, 2), sport: 'running', prescribed_duration_minutes: 90, prescribed_intensity_zone: 'Z3', status: 'pending' },
  { id: 'p2', athlete_id: 'athleteA', date: addDays(today, 5), sport: 'running', prescribed_duration_minutes: 60, prescribed_intensity_zone: 'Z2', status: 'pending' },
  { id: 'p3', athlete_id: 'athleteA', date: addDays(today, 9), sport: 'running', prescribed_duration_minutes: 45, prescribed_intensity_zone: 'Z2', status: 'pending' },
];

const adaptationRecord = {
  id: 'adapt1',
  athlete_id: 'athleteA',
  as_of: today,
  proposal_json: JSON.stringify({
    decision: 'reduce',
    warranted: true,
    proposals: [
      {
        original: { date: planRows[0].date, sport: 'running', duration_minutes: 90, intensity_zone: 'Z3' },
        proposed: { duration_minutes: 45, intensity_zone: 'Z2' },
      },
    ],
  }),
};

function fixture(options: { stored?: any[]; adaptation?: any[] } = {}) {
  const { sessions, metrics } = history();
  const calls = { sessionFilter: 0, create: 0, update: 0 };
  const paged = (rows: any[]) =>
    vi.fn(async (_scope: any, _sort: any, limit = 250, offset = 0) => rows.slice(offset, offset + limit));

  const sessionFilter = vi.fn(async (scope: any, sort: any, limit = 250, offset = 0) => {
    calls.sessionFilter += 1;
    return paged(sessions)(scope, sort, limit, offset);
  });

  const stored = options.stored ?? [];
  const entities: any = {
    WorkoutSession: { filter: sessionFilter },
    DailyMetrics: { filter: paged(metrics) },
    TrainingPlanSession: { filter: paged(planRows) },
    AthleteAdaptation: { filter: vi.fn(async () => options.adaptation ?? []) },
    IndividualResponse: {
      filter: vi.fn(async () => stored),
      create: vi.fn(async (payload: any) => {
        calls.create += 1;
        return { ...payload, id: 'created' };
      }),
      update: vi.fn(async (id: string, payload: any) => {
        calls.update += 1;
        return { ...payload, id };
      }),
    },
  };

  const base44: any = {
    auth: { me: vi.fn(async () => ({ id: 'ownerA', role: 'user' })) },
    asServiceRole: { entities },
  };

  const run = async (payload: any, method = 'POST') => {
    const res = await handleIndividualResponse(
      base44,
      new Request('https://test.example/individualResponse', {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify(payload) } : {}),
      }),
    );
    return { status: res.status, json: await res.json() };
  };

  return { run, calls, entities };
}

describe('Individual response handler: access', () => {
  it('rejects a guest and a non-POST request', async () => {
    const t = fixture();
    const res = await handleIndividualResponse(
      { auth: { me: vi.fn(async () => null) } } as any,
      new Request('https://test.example/individualResponse', { method: 'POST', body: '{}' }),
    );
    expect(res.status).toBe(401);
    expect((await t.run({ athlete_id: 'athleteA' }, 'GET')).status).toBe(405);
  });

  it('validates the body before touching any athlete data', async () => {
    const t = fixture();
    expect((await t.run({ athlete_id: 'bad id!' })).status).toBe(400);
    expect((await t.run({ athlete_id: 'athleteA', extra: true })).status).toBe(400);
    expect((await t.run({ athlete_id: 'athleteA', today: '2026-13-40' })).status).toBe(400);
    expect(t.calls.sessionFilter).toBe(0);
  });

  it('refuses an athlete the caller does not own', async () => {
    const t = fixture();
    const result = await t.run({ athlete_id: 'someoneElse' });
    expect(result.status).toBe(404);
    expect(t.calls.sessionFilter).toBe(0);
  });

  it('gates the assessment on a paid plan', async () => {
    vi.mocked(assertPaidPlan).mockResolvedValueOnce({ ok: false, plan: 'free' });
    const t = fixture();
    const result = await t.run({ athlete_id: 'athleteA' });
    expect(result.status).toBe(200);
    expect(result.json.gated).toBe(true);
    expect(t.calls.create).toBe(0);
  });
});

describe('Individual response handler: persistence', () => {
  it('fits, simulates and stores a deterministic assessment without a model call', async () => {
    const t = fixture({ adaptation: [adaptationRecord] });
    const result = await t.run({ athlete_id: 'athleteA' });
    expect(result.status).toBe(200);
    expect(result.json.cached).toBe(false);
    expect(result.json.response.status).toBe('authoritative');
    expect(t.calls.create).toBe(1);

    const models = JSON.parse(result.json.response.models_json);
    expect(models[0].sport).toBe('running');
    expect(models[0].coefficients.ctl_ci_pct_per_10[0]).toBeGreaterThan(0);
    expect(models[0].validation.beats_baseline).toBe(true);

    const simulation = JSON.parse(result.json.response.simulation_json);
    expect(simulation.available).toBe(true);
    expect(simulation.changes_applied).toBe(1);
    expect(simulation.delta.total_load).toBeLessThan(0);

    const forecast = JSON.parse(result.json.response.forecast_json);
    expect(forecast.available).toBe(true);
    expect(forecast.scenarios.length).toBeGreaterThanOrEqual(3);
  });

  it('reuses a stored assessment for the same day instead of re-reading history', async () => {
    const t = fixture({
      stored: [
        {
          id: 'stored1',
          athlete_id: 'athleteA',
          as_of: today,
          status: 'authoritative',
          generated_at: new Date().toISOString(),
        },
      ],
    });
    const result = await t.run({ athlete_id: 'athleteA' });
    expect(result.json.cached).toBe(true);
    expect(result.json.response.id).toBe('stored1');
    expect(t.calls.sessionFilter).toBe(0);
    expect(t.calls.create).toBe(0);
  });

  it('rebuilds in place when a refresh is requested', async () => {
    const t = fixture({
      stored: [
        {
          id: 'stored1',
          athlete_id: 'athleteA',
          as_of: today,
          status: 'authoritative',
          generated_at: new Date().toISOString(),
        },
      ],
    });
    const result = await t.run({ athlete_id: 'athleteA', refresh: true });
    expect(result.json.cached).toBe(false);
    expect(t.calls.update).toBe(1);
    expect(t.calls.create).toBe(0);
    expect(t.entities.IndividualResponse.update.mock.calls[0][0]).toBe('stored1');
  });

  it('simulates the plan as written when no proposal is stored', async () => {
    const t = fixture({ adaptation: [] });
    const result = await t.run({ athlete_id: 'athleteA' });
    const simulation = JSON.parse(result.json.response.simulation_json);
    expect(simulation.available).toBe(true);
    expect(simulation.changes_applied).toBe(0);
    expect(simulation.delta.total_load).toBe(0);
  });
});