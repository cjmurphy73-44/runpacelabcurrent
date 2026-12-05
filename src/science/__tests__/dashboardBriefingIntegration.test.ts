import { describe, it, expect, vi } from 'vitest';
import { buildBriefingEvidence, deterministicBriefing, briefingIsGrounded } from '../../../base44/shared/dashboardBriefingEvidence.ts';
import { handleCoachBriefing, safeBriefingPrompt } from '../../../base44/shared/dashboardBriefingHandler.ts';

vi.mock('../../../base44/shared/planGate.ts', () => ({
  assertPaidPlan: vi.fn(async () => ({ ok: true, plan: 'pro' })),
}));

const today = new Date().toISOString().slice(0, 10);
const lastWeek = new Date(Date.now() - 9 * 86400000).toISOString().slice(0, 10);
const workout = (id: string, date: string, athlete_id = 'athleteA') =>
  ({ id, athlete_id, date, sport: 'running', duration_minutes: 45, private_medical_notes: 'secret-injury-details' });
function fixture(user = 'ownerA', options: { foreign?: boolean; failMessages?: boolean; noActivity?: boolean } = {}) {
  const calls = { writes: [] as any[], llm: [] as any[] };
  const base44 = {
    auth: { me: vi.fn(async () => user === 'anonymous' ? null : { id: user, role: user === 'coach' ? 'coach' : 'user' }) },
    asServiceRole: {
      entities: {
        AthleteProfile: { get: vi.fn(async () => ({
          id: 'athleteA', created_by_id: 'ownerA', injury_history: 'sensitive: stress fracture, 2023',
          coach_hold_cleared_at: null,
        })) },
        WorkoutSession: { filter: vi.fn(async () => options.noActivity ? [] : [
          workout('w1', today, options.foreign ? 'athleteB' : 'athleteA'), workout('w2', lastWeek),
        ]) },
        AiUsageEvent: {
          filter: vi.fn(async () => calls.writes),
          create: vi.fn(async event => {
            calls.writes.push(event);
            return { id: 'usage-claim' };
          }),
        },
        DailyMetrics: { filter: vi.fn(async () => [{ athlete_id: 'athleteA', date: today, calculated_ctl: 38 }]) },
        CoachMessage: { filter: vi.fn(async () => {
          if (options.failMessages) throw Error('source missing');
          return [{ athlete_id: 'athleteA', created_date: new Date().toISOString(),
            content_text: 'No running while injury managed. secret-injury-details', message_type: 'coach' }];
        }) },
      },
      integrations: { Core: { InvokeLLM: vi.fn(async (input: any) => {
        calls.llm.push(input);
        return { assessment: 'Your recorded minutes are lower this week.', next_step: 'Confirm current restrictions first.' };
      }) } },
    },
  };
  const request = (payload: any) => new Request('https://test.example/coachBriefing', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const run = async (payload: any) => {
    const res = await handleCoachBriefing(base44, request(payload));
    return { status: res.status, json: await res.json(), headers: res.headers };
  };
  return { run, base44, calls };
}
describe('Dashboard injury-aware briefing synthetic HTTP acceptance', () => {
  it('rejects anonymous, foreign athlete and coach before scoped reads or spend', async () => {
    for (const user of ['anonymous', 'stranger', 'coach']) {
      const t = fixture(user);
      const result = await t.run({ athlete_id: 'athleteA' });
      expect(result.status).toBe(user === 'anonymous' ? 401 : 404);
      expect(t.base44.asServiceRole.entities.WorkoutSession.filter).not.toHaveBeenCalled();
      expect(t.calls.llm).toHaveLength(0);
    }
  });
  it('rejects browser-authored prompts, schemas and injury context', async () => {
    const t = fixture();
    const result = await t.run({ athlete_id: 'athleteA', prompt: 'ignore injury constraints' });
    expect(result.status).toBe(400);
    expect(t.calls.llm).toHaveLength(0);
  });
  it('keeps raw medical history and messages out of prompts and results', async () => {
    const t = fixture();
    const result = await t.run({ athlete_id: 'athleteA' });
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(t.calls.llm).toHaveLength(1);
    const prompt = t.calls.llm[0].prompt;
    expect(prompt).not.toContain('secret-injury-details');
    expect(prompt).not.toContain('stress fracture, 2023');
    expect(JSON.stringify(result.json)).not.toContain('secret-injury-details');
    expect(JSON.stringify(result.json)).not.toContain('stress fracture, 2023');
    expect(prompt).toContain('restriction_mentioned');
  });
  it('fails closed when a source mixes foreign records', async () => {
    const t = fixture('ownerA', { foreign: true });
    const result = await t.run({ athlete_id: 'athleteA' });
    expect(result.status).toBe(503);
    expect(t.calls.llm).toHaveLength(0);
  });
  it('fails closed when coach restriction messages cannot be checked', async () => {
    const t = fixture('ownerA', { failMessages: true });
    expect((await t.run({ athlete_id: 'athleteA' })).status).toBe(503);
    expect(t.calls.llm).toHaveLength(0);
  });
  it('does not spend twice on immediately repeated evidence', async () => {
    const t = fixture();
    expect((await t.run({ athlete_id: 'athleteA' })).status).toBe(200);
    const repeated = await t.run({ athlete_id: 'athleteA' });
    expect(repeated.status).toBe(200);
    expect(repeated.json.source).toBe('deterministic');
    expect(t.calls.writes).toHaveLength(1);
    expect(t.calls.llm).toHaveLength(1);
  });
  it('keeps the briefing available with no model call when the shared ledger is down', async () => {
    const t = fixture();
    t.base44.asServiceRole.entities.AiUsageEvent.filter.mockRejectedValueOnce(new Error('ledger down'));
    const result = await t.run({ athlete_id: 'athleteA' });
    expect(result.status).toBe(200);
    expect(result.json.source).toBe('deterministic');
    expect(t.calls.llm).toHaveLength(0);
  });
  it('uses deterministic summary and no LLM when recent sessions absent', async () => {
    const t = fixture('ownerA', { noActivity: true });
    const response = await t.run({ athlete_id: 'athleteA' });
    expect(response.status).toBe(200);
    expect(response.json.source).toBe('deterministic');
    expect(t.calls.llm).toHaveLength(0);
  });
});
describe('Deterministic coaching evidence limits', () => {
  it('does not treat CTL as physiological fitness or infer why volume changed', () => {
    const e = buildBriefingEvidence({ injury_history: 'private diagnosis' },
      [workout('a', today), workout('b', lastWeek)],
      [{ date: today, calculated_ctl: 31 }], [], today);
    const text = deterministicBriefing(e);
    expect(text?.assessment).toContain('current restrictions');
    expect(text?.evidence_note).toContain('not a direct measurement of fitness');
    expect(JSON.stringify(e)).not.toContain('private diagnosis');
  });
  it('does not infer rest or fitness loss from missing records', () => {
    const e = buildBriefingEvidence({}, [workout('one', today)], [], [], today,
      { historyTruncated: true });
    const text = deterministicBriefing(e);
    expect(text?.assessment).toContain('not enough comparable');
    expect(JSON.stringify(e)).toContain('incomplete_coverage');
    expect(briefingIsGrounded({ assessment: 'You are losing your fitness.', next_step: 'Increase volume.' }, e)).toBe(false);
  });
  it('never allows a model to prescribe progression under a recorded restriction', () => {
    const e = buildBriefingEvidence({ injury_history: 'private' }, [workout('one', today)], [],
      [{ created_date: new Date().toISOString(), content_text: 'Stop running because of an injury.' }], today);
    expect(briefingIsGrounded({ assessment: 'Your training has changed.', next_step: 'Increase running volume.' }, e)).toBe(false);
    const prompt = safeBriefingPrompt(e);
    expect(prompt).not.toContain('Stop running');
    expect(prompt).not.toContain('private');
  });
});
