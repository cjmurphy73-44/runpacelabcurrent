import { describe, expect, it, vi } from 'vitest';
import {
  briefingIsGrounded,
  buildBriefingEvidence,
  deterministicBriefing,
} from '../../base44/shared/dashboardBriefingEvidence.ts';
import { handleCoachBriefing, safeBriefingPrompt } from '../../base44/shared/dashboardBriefingHandler.ts';

vi.mock('../../base44/shared/planGate.ts', () => ({
  assertPaidPlan: vi.fn(async () => ({ ok: true, plan: 'pro' })),
}));

const today = new Date().toISOString().slice(0, 10);
const earlier = new Date(Date.now() - 9 * 86400000).toISOString().slice(0, 10);

const workout = (id: string, date: string) => ({
  id,
  athlete_id: 'athleteA',
  date,
  sport: 'running',
  duration_minutes: 45,
});

const weeklyRow = {
  athlete_id: 'athleteA',
  week_start: '2026-12-07',
  status: 'complete',
  headline: 'Four sessions recorded, load held against your four-week average.',
  completed_vs_planned: '3 of 4 planned sessions completed.',
  load_trend: 'Weekly load is +4% against your four-week average.',
  recovery_pace: 'Readiness averaged 58 across 5 days.',
  next_week: [{ action: 'Keep the long run easy.', basis: 'recovery.pace', kind: 'inference' }],
  evidence_gaps: ['Recovery was recorded on 5 of 7 days.'],
};

const adaptationRow = {
  athlete_id: 'athleteA',
  state: 'uncertain',
  confidence: 'low',
  explanation: 'Load is rising and being completed, but no stream-recorded session shows the response.',
  performance: { available: false },
  recovery: { pace: 'keeping_pace' },
  load_state: { delta_pct: 12, atl_ctl_ratio: 1.05 },
  working: [{ text: 'Completion held at 88%.', basis: 'adherence.completion_pct', provenance: 'calculated' }],
  not_working: [{ text: 'No comparable stream sessions.', basis: 'performance.available', provenance: 'measured' }],
};

function fixture(options: { withContinuity?: boolean } = {}) {
  const calls = { llm: [] as any[] };
  const entities: any = {
    AthleteProfile: {
      get: vi.fn(async () => ({
        id: 'athleteA',
        created_by_id: 'ownerA',
        injury_history: '',
        coach_hold_cleared_at: null,
      })),
    },
    WorkoutSession: { filter: vi.fn(async () => [workout('w1', today), workout('w2', earlier)]) },
    DailyMetrics: { filter: vi.fn(async () => [{ athlete_id: 'athleteA', date: today, calculated_ctl: 38 }]) },
    CoachMessage: { filter: vi.fn(async () => []) },
    AiUsageEvent: {
      filter: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: 'usage-claim' })),
    },
  };
  if (options.withContinuity) {
    entities.WeeklySynthesis = { filter: vi.fn(async () => [weeklyRow]) };
    entities.AthleteAdaptation = { filter: vi.fn(async () => [adaptationRow]) };
  }
  const base44 = {
    auth: { me: vi.fn(async () => ({ id: 'ownerA', role: 'user' })) },
    asServiceRole: {
      entities,
      integrations: {
        Core: {
          InvokeLLM: vi.fn(async (input: any) => {
            calls.llm.push(input);
            return {
              assessment: 'Four sessions were recorded and load held steady. Recent weeks remain uncertain.',
              next_step: 'Keep the next session easy and record recovery.',
            };
          }),
        },
      },
    },
  };
  const run = async () => {
    const res = await handleCoachBriefing(
      base44,
      new Request('https://test.example/coachBriefing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ athlete_id: 'athleteA' }),
      }),
    );
    return { status: res.status, json: await res.json() };
  };
  return { run, calls, entities };
}

describe('Coach briefing continuity', () => {
  it('reads the stored weekly synthesis and the adaptation record', async () => {
    const t = fixture({ withContinuity: true });
    const result = await t.run();
    expect(result.status).toBe(200);
    expect(result.json.weekly_source).toBe('stored_synthesis');
    expect(result.json.adaptation_state).toBe('uncertain');
  });

  it('passes the stored week and the direction to the model, not a recomputation', async () => {
    const t = fixture({ withContinuity: true });
    await t.run();
    const prompt = t.calls.llm[0].prompt;
    expect(prompt).toContain('Four sessions recorded, load held against your four-week average.');
    expect(prompt).toContain('"state":"uncertain"');
    expect(prompt).toContain('authoritative statement of this week');
    // No identifiers or athlete-authored text leak into the prompt.
    expect(prompt).not.toContain('athleteA');
  });

  it('keeps the briefing available when neither continuity source exists', async () => {
    const t = fixture();
    const result = await t.run();
    expect(result.status).toBe(200);
    expect(result.json.weekly_source).toBe('derived');
    expect(result.json.adaptation_state).toBeNull();
    expect(t.calls.llm).toHaveLength(1);
  });

  it('survives an unavailable continuity source without failing the briefing', async () => {
    const t = fixture({ withContinuity: true });
    t.entities.WeeklySynthesis.filter.mockRejectedValueOnce(new Error('source down'));
    t.entities.AthleteAdaptation.filter.mockRejectedValueOnce(new Error('source down'));
    const result = await t.run();
    expect(result.status).toBe(200);
    expect(result.json.weekly_source).toBe('derived');
  });
});

describe('Direction is not upgraded by the model', () => {
  const evidence = () =>
    buildBriefingEvidence(
      { injury_history: '' },
      [workout('w1', today), workout('w2', earlier)],
      [{ date: today, calculated_ctl: 38 }],
      [],
      today,
      {
        weekly: {
          available: true,
          headline: weeklyRow.headline,
          completed_vs_planned: weeklyRow.completed_vs_planned,
          load_trend: weeklyRow.load_trend,
          recovery_pace: weeklyRow.recovery_pace,
          next_week: ['Keep the long run easy.'],
          gaps: weeklyRow.evidence_gaps,
        },
        adaptation: {
          available: true,
          state: 'uncertain',
          confidence: 'low',
          performance_available: false,
        },
      },
    );

  it('uses the stored weekly headline in the deterministic fallback', () => {
    const text = deterministicBriefing(evidence());
    expect(text?.assessment).toContain('Four sessions recorded');
    expect(text?.assessment).toContain('read uncertain at low confidence');
  });

  it('rejects a model that claims progress the data does not support', () => {
    expect(
      briefingIsGrounded(
        { assessment: 'You are progressing well.', next_step: 'Keep going.' },
        evidence(),
      ),
    ).toBe(false);
    expect(
      briefingIsGrounded(
        { assessment: 'You are losing your fitness.', next_step: 'Rebuild volume.' },
        evidence(),
      ),
    ).toBe(false);
    expect(
      briefingIsGrounded(
        { assessment: 'Your measured improvement is clear.', next_step: 'Keep going.' },
        evidence(),
      ),
    ).toBe(false);
  });

  it('accepts a model that stays inside the recorded direction', () => {
    expect(
      briefingIsGrounded(
        {
          assessment: 'Four sessions were recorded and load held steady. Recent weeks remain uncertain.',
          next_step: 'Keep the next session easy and record recovery.',
        },
        evidence(),
      ),
    ).toBe(true);
  });

  it('tells the model not to restate the week differently', () => {
    const prompt = safeBriefingPrompt(evidence());
    expect(prompt).toContain('do not restate its numbers differently');
    expect(prompt).toContain('never call training progressing');
  });
});