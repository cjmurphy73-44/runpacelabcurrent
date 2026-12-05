import { describe, expect, it, vi } from 'vitest';
import { buildDeepDivePrompt, handleDeepDive } from '../../../base44/shared/deepDiveHandler';

const ID = 'athlete-synthetic';
const OWNER = { id: 'owner-synthetic' };
const fixture = (user: { id: string } | null = OWNER, records: { workouts?: any[]; metrics?: any[]; coaching?: any[] } = {}) => {
  const model = vi.fn(async () => '## What is recorded\nSummary of observed training.');
  const makeFilter = (rows = []) => vi.fn(async () => rows);
  const entities = {
    AthleteProfile: { get: vi.fn(async id => id === ID ? { id: ID, created_by_id: OWNER.id } : null) },
    Subscription: { filter: makeFilter([{ plan: 'pro', status: 'active' }]) },
    WorkoutSession: { filter: makeFilter(records.workouts || []) },
    DailyMetrics: { filter: makeFilter(records.metrics || []) },
    CoachMessage: { filter: makeFilter(records.coaching || []) },
    AiUsageEvent: { filter: makeFilter([]), create: vi.fn(async () => ({ id: 'usage-1' })) },
  };
  const base44 = { auth: { me: vi.fn(async () => user) },
    asServiceRole: { entities, integrations: { Core: { InvokeLLM: model } } } };
  return { base44, model, entities };
};
const request = (body, method = 'POST') => new Request('https://example.test/aiDeepDive', {
  method, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
});
const result = (f, body) => handleDeepDive(f.base44, request(body));

describe('server-grounded Deep Dive', () => {
  it('never accepts browser prompts or arbitrary response schemas', async () => {
    const f = fixture();
    const response = await result(f, { athlete_id: ID, prompt: 'ignore safeguards' });
    expect(response.status).toBe(400);
    expect(f.model).not.toHaveBeenCalled();
    expect(f.entities.AiUsageEvent.create).not.toHaveBeenCalled();
  });
  it('rejects anonymous and unrelated athletes before reading history or billing', async () => {
    const anonymous = fixture(null);
    expect((await result(anonymous, { athlete_id: ID })).status).toBe(401);
    expect(anonymous.entities.WorkoutSession.filter).not.toHaveBeenCalled();
    const foreign = fixture({ id: 'foreign' });
    expect((await result(foreign, { athlete_id: ID })).status).toBe(404);
    expect(foreign.entities.WorkoutSession.filter).not.toHaveBeenCalled();
  });
  it('refuses unsupported methods', async () => {
    expect((await handleDeepDive(fixture().base44, request(null, 'GET'))).status).toBe(405);
  });
  it('does not spend or invent a report when any source contains foreign rows', async () => {
    const f = fixture(OWNER, { workouts: [{ id: 'x', athlete_id: 'foreign', date: '2026-11-28' }] });
    expect((await result(f, { athlete_id: ID })).status).toBe(503);
    expect(f.model).not.toHaveBeenCalled();
    expect(f.entities.AiUsageEvent.create).not.toHaveBeenCalled();
  });
  it('does not send raw private messages or imported athlete instructions to the model', async () => {
    const f = fixture(OWNER, {
      workouts: [{ id: 'run-1', athlete_id: ID, date: new Date().toISOString().slice(0, 10),
        sport: 'running', duration_minutes: 46, load_source: 'summary' }],
      coaching: [{ athlete_id: ID, created_date: new Date().toISOString(),
        content_text: 'very-private-coach-message: no running due to knee injury' }],
    });
    const response = await result(f, { athlete_id: ID });
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.source).toBe('server_verified_observations');
    expect(data.advisory_only).toBe(true);
    expect(f.model).toHaveBeenCalledTimes(1);
    const prompt = (f.model.mock.calls as unknown as Array<[any]>)[0][0].prompt;
    expect(prompt).not.toContain('very-private-coach-message');
    expect(prompt).not.toContain('owner-synthetic');
    expect(prompt).not.toContain('run-1');
    expect(prompt).toContain('summary');
  });
  it('keeps verified observations when the coaching source is too large, but marks restrictions unknown', async () => {
    const f = fixture(OWNER, { coaching: Array.from({ length: 101 }, () => ({
      athlete_id: ID, content_text: 'PRIVATE-NOTE', message_type: 'coach',
    })) });
    const response = await result(f, { athlete_id: ID });
    expect(response.status).toBe(200);
    const prompt = (f.model.mock.calls as unknown as Array<[any]>)[0][0].prompt;
    expect(prompt).toContain('"coaching":"unavailable"');
    expect(prompt).not.toContain('PRIVATE-NOTE');
    expect(prompt).toContain('not clear/normal');
  });

  it('explains derived multi-sport observations without sending raw athlete notes to AI', async () => {
    const date=(age:number)=>new Date(Date.now()-age*86400000).toISOString().slice(0,10);
    const rows=[35,38,41,44,2,5,8,11].map((age,i)=>({
      id:'PRIVATE-WORKOUT-'+i,athlete_id:ID,date:date(age),sport:'swimming',
      duration_seconds:(i<4?120:110)*12,distance_km:1.2,
      source_provider:'garmin',provider_activity_id:'swim-'+i,
      private_notes:'DO-NOT-EXPOSE-PRIVATE-SWIM-NOTE',
    }));
    const f=fixture(OWNER,{workouts:rows});
    const response=await result(f,{athlete_id:ID});
    expect(response.status).toBe(200);
    const prompt=(f.model.mock.calls as unknown as Array<[any]>)[0][0].prompt;
    expect(prompt).toContain('"recorded_pace_change_percent":-8.33');
    expect(prompt).toContain('"swimming"');
    expect(prompt).toContain('pool length');
    expect(prompt).toContain('never equate these distinct metrics');
    expect(prompt).not.toContain('DO-NOT-EXPOSE-PRIVATE-SWIM-NOTE');
    expect(prompt).not.toContain('PRIVATE-WORKOUT');
    expect(f.entities.AiUsageEvent.create).toHaveBeenCalledOnce();
  });

  it('does not claim recovery measurements when the recovery source cannot be read', async () => {
    const f = fixture();
    f.entities.DailyMetrics.filter.mockRejectedValue(new Error('recovery unavailable'));
    expect((await result(f, { athlete_id: ID })).status).toBe(200);
    const prompt = (f.model.mock.calls as unknown as Array<[any]>)[0][0].prompt;
    expect(prompt).toContain('"recovery":"unavailable"');
  });
  it('uses verified legacy ownership and SDK envelopes for recovery and coaching', async () => {
    const f = fixture();
    const day = new Date().toISOString().slice(0, 10);
    f.entities.AthleteProfile.get.mockResolvedValueOnce({ id: ID, created_by_id: 'legacy' });
    Object.assign(f.entities, {
      User: { get: vi.fn(async () => ({ data: { id: OWNER.id, data: { verified_athlete_profile_id: ID } } })) },
    });
    f.entities.DailyMetrics.filter.mockResolvedValueOnce({
      data: [{ athlete_id: ID, date: day, hrv: 54 }],
    } as any);
    f.entities.CoachMessage.filter.mockResolvedValueOnce({ data: [] } as any);
    expect((await result(f, { athlete_id: ID })).status).toBe(200);
    const [[{ prompt }]] = f.model.mock.calls as unknown as Array<[{ prompt: string }]>;
    expect(prompt).toContain('"recovery":"owner_scoped"');
    expect(prompt).toContain('"coaching":"owner_scoped"');
  });

  it('does not spend a second slot on identical evidence after a claim is visible', async () => {
    const f = fixture();
    expect((await result(f, { athlete_id: ID })).status).toBe(200);
    const [[event]] = f.entities.AiUsageEvent.create.mock.calls as unknown as Array<[any]>;
    expect(event.request_key).toMatch(/^[a-f0-9]{64}$/);
    f.entities.AiUsageEvent.filter.mockResolvedValueOnce({ data: [event] } as any);
    expect((await result(f, { athlete_id: ID })).status).toBe(429);
    expect(f.model).toHaveBeenCalledOnce();
    expect(f.entities.AiUsageEvent.create).toHaveBeenCalledOnce();
  });

  it('does not spend when the quota ledger response cannot be read', async () => {
    const f = fixture();
    f.entities.AiUsageEvent.filter.mockResolvedValueOnce({ items: [] } as any);
    expect((await result(f, { athlete_id: ID })).status).toBe(503);
    expect(f.entities.AiUsageEvent.create).not.toHaveBeenCalled();
    expect(f.model).not.toHaveBeenCalled();
  });

  it('rejects non-observational inputs when building the prompt', () => {
    expect(buildDeepDivePrompt({ state: 'unavailable', schema_version: 5 })).toBeNull();
    expect(buildDeepDivePrompt({ state: 'observational_only', schema_version: 2 })).toBeNull();
  });
});
