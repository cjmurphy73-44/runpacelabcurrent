import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { getOwnedAthlete } from '../../../base44/shared/ownership.ts';

const athleteId = 'athlete-fixture';
const owner = { id: 'owner-fixture', role: 'user' };
const coach = { id: 'coach-fixture', role: 'coach' };
const unrelated = { id: 'unrelated-fixture', role: 'user' };
const otherCoach = { id: 'unassigned-fixture', role: 'coach' };
const testDate = new Date();
testDate.setHours(0, 0, 0, 0);
const day = testDate.toISOString().slice(0, 10);
const authorized = {
  coach_user_id: coach.id, athlete_profile_id: athleteId, status: 'active', authorization_source: 'admin_reviewed',
};
const draft = {
  id: 'plan-fixture', athlete_id: athleteId, created_by_id: owner.id, status: 'draft',
  plan_title: 'Fixture plan',
  weekly_plans: [{ week_number: 1, days: [{ date: day, sport: 'running', session_type: 'rest' }] }],
};
const bundles = new Map();

// Emulates a compliant model: it reads the periodization constraint table the function
// computes and returns a plan that lands on those weekly targets. Keeps the authorization
// fixture independent of the periodization math.
function planFromPrompt(prompt) {
  const rows = [...String(prompt).matchAll(/^Week (\d+) \((\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})\).*?target (\d+) min/gm)];
  const parse = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  return {
    id: 'plan-fixture', athlete_id: athleteId, created_by_id: owner.id, status: 'draft',
    plan_title: 'Fixture plan',
    athlete_summary: 'Fixture summary',
    weekly_plans: rows.map(([, num, start, , target]) => {
      const startMs = parse(start);
      const minutes = Math.round(Number(target) / 6);
      return {
        week_number: Number(num),
        start_date: start,
        theme: 'Fixture',
        totals: `${target} min`,
        days: Array.from({ length: 7 }, (_, i) => ({
          date: iso(startMs + i * 86400000),
          day_name: '',
          session_type: i === 0 ? 'rest' : 'easy',
          sport: 'running',
          title: 'Easy',
          prescribed_duration_minutes: i === 0 ? 0 : minutes,
          prescribed_intensity_zone: i === 0 ? 'rest' : 'Z2',
          description: 'Fixture session.',
        })),
      };
    }),
    macrocycle: rows.map(([, num, start, end]) => ({
      week_number: Number(num), start_date: start, end_date: end, phase: 'Build', key_session: 'Fixture', deload: false,
    })),
  };
}

it('resolves a wearable profile using persisted ownership and a reviewed administrator mapping', async () => {
  const archivedProfile = { id: athleteId, created_by_id: 'system-fixture' };
  const get = vi.fn(async () => archivedProfile);
  const user = { id: owner.id, role: 'user', athlete_profile_id: athleteId };
  const User = { get: vi.fn(async () => user) };
  const base44 = { asServiceRole: { entities: { User, AthleteProfile: { get, filter: vi.fn(async () => []) } } } };

  expect(await getOwnedAthlete(base44, owner.id)).toBeNull();
  expect(get).not.toHaveBeenCalled();
  User.get.mockResolvedValue({ ...user, verified_athlete_profile_id: athleteId });
  expect(await getOwnedAthlete(base44, owner.id)).toBeNull();
  User.get.mockResolvedValue({ ...user, role: 'admin', verified_athlete_profile_id: athleteId });
  expect(await getOwnedAthlete(base44, owner.id)).toEqual(archivedProfile);
});

async function invoke(name, base44, body) {
  if (!bundles.has(name)) {
    bundles.set(name, build({
      entryPoints: [`base44/functions/${name}/entry.ts`],
      bundle: true, write: false, platform: 'node', format: 'iife',
      plugins: [{
        name: 'test-base44-client',
        setup(builder) {
          builder.onResolve({ filter: /^npm:@base44\/sdk@/ }, () => ({ path: 'sdk', namespace: 'fixture' }));
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents: 'export function createClientFromRequest() { return globalThis.base44; }',
          }));
        },
      }],
    }).then(result => result.outputFiles[0].text));
  }
  let handler;
  runInNewContext(await bundles.get(name), {
    base44, Request, Response, TextDecoder, TextEncoder, crypto,
    console: { error: vi.fn(), warn: vi.fn(), log: vi.fn() },
    Deno: { serve: fn => { handler = fn; }, env: { get: () => undefined } },
  });
  return handler(new Request('https://staging.example.test/function', { method: 'POST', body: JSON.stringify(body) }));
}

function fixture(user, grant, subscription = [{ plan: 'coach_pro', status: 'trialing' }]) {
  const entities = {
    AthleteProfile: {
      get: vi.fn(async id => id === athleteId ? { id: athleteId, created_by_id: owner.id } : null),
      filter: vi.fn(async query => query.created_by_id === owner.id ? [{ id: athleteId, created_by_id: owner.id }] : []),
      update: vi.fn(async () => ({})),
    },
    User: { get: vi.fn(async () => user) },
    CoachAthleteAssignment: { filter: vi.fn(async () => grant ? [grant] : []) },
    Subscription: { filter: vi.fn(async () => subscription) },
    WorkoutSession: { filter: vi.fn(async () => []), get: vi.fn(async () => null) },
    AthleteSessionReflection: { filter: vi.fn(async () => []) },
    PhysiologicalBaselines: { filter: vi.fn(async () => []) },
    DailyMetrics: { filter: vi.fn(async () => []), upsert: vi.fn(async () => ({ created: 0, updated: 1 })) },
    TrainingPlan: {
      get: vi.fn(async id => id === draft.id ? draft : null),
      create: vi.fn(async value => ({ ...value, id: 'draft-fixture' })),
      filter: vi.fn(async () => []),
      update: vi.fn(async (id, value) => ({ id, ...value })),
    },
    TrainingPlanSession: {
      get: vi.fn(async () => ({ id: 'session-fixture', athlete_id: athleteId, status: 'completed' })),
      filter: vi.fn(async () => []),
      create: vi.fn(async row => ({ ...row, id: 'new-session-fixture' })),
      bulkCreate: vi.fn(async () => ({})),
      bulkUpdate: vi.fn(async () => ({})),
    },
    BetaFeedback: { filter: vi.fn(async () => []), create: vi.fn(async () => ({ id: 'feedback-fixture' })) },
    // Durable AI spend ledger. Empty, so an authorized caller still gets its slot.
    AiUsageEvent: { filter: vi.fn(async () => []), create: vi.fn(async value => ({ ...value, id: 'usage-fixture' })) },
  };
  const InvokeLLM = vi.fn(async (args) => planFromPrompt(args?.prompt ?? ''));
  const connector = vi.fn(() => { throw Error('Unexpected outside connector'); });
  return {
    auth: { me: vi.fn(async () => user) },
    integrations: { Core: { InvokeLLM } },
    asServiceRole: { entities, integrations: { Core: { InvokeLLM } }, connectors: { getConnection: connector } },
  };
}

const functions = [
  ['generateTrainingPlan', { athlete_id: athleteId }],
  ['commitTrainingPlan', { plan_id: draft.id }],
  ['generateRaceStrategy', { athlete_id: athleteId, event_type: '5K' }],
  ['refreshTelemetryState', { athlete_id: athleteId }],
];

describe('recovery entry authorization', () => {
  it.each([[null, 401], [coach, 404]])('denies non-owners before saving recovery', async (user, status) => {
    const base44 = fixture(user, authorized);
    const result = await invoke('saveDailyRecovery', base44, { athlete_id: athleteId, records: [{ date: day, sleep_score: 76 }] });
    expect(result.status).toBe(status);
    expect(base44.asServiceRole.entities.DailyMetrics.upsert).not.toHaveBeenCalled();
  });

  it('updates the owner and date once, with explicitly reported readiness separated from the calculated score', async () => {
    const base44 = fixture(owner);
    const result = await invoke('saveDailyRecovery', base44, {
      athlete_id: athleteId,
      records: [{ date: day, sleep_score: 70 }, { date: day, hrv: 58, readiness_score: 75 }],
    });
    expect(result.status).toBe(200);
    expect(base44.asServiceRole.entities.DailyMetrics.upsert).toHaveBeenCalledWith([{
      athlete_id: athleteId, date: day, sleep_score: 70, hrv: 58, recovery_source: 'manual',
      provider_readiness_score: 75, provider_readiness_source: 'manual',
    }], { key: ['athlete_id', 'date'] });
  });

  it('rejects a batch attempting to replace a calculated load field before any writes', async () => {
    const base44 = fixture(owner);
    const result = await invoke('saveDailyRecovery', base44, {
      athlete_id: athleteId,
      records: [{ date: day, sleep_score: 70 }, { date: day, calculated_tsb: 200 }],
    });
    expect(result.status).toBe(400);
    expect(base44.asServiceRole.entities.DailyMetrics.upsert).not.toHaveBeenCalled();
  });
});

describe('unpaid and lapsed subscriptions', () => {
  it.each([
    ['free tier', [{ plan: 'free', status: 'active' }]],
    ['canceled plan', [{ plan: 'pro', status: 'canceled' }]],
    ['expired period', [{ plan: 'pro', status: 'active', current_period_end: '2020-01-01T00:00:00.000Z' }]],
  ])('denies AI work for a %s before any model spend', async (_label, subscription) => {
    for (const [name, payload] of [
      ['generateRaceStrategy', { athlete_id: athleteId, event_type: '5K' }],
      ['generateTrainingPlan', { athlete_id: athleteId }],
    ]) {
      const base44 = fixture(owner, null, subscription);
      expect((await invoke(name, base44, payload)).status, name).toBe(402);
      expect(base44.asServiceRole.integrations.Core.InvokeLLM, name).not.toHaveBeenCalled();
      expect(base44.asServiceRole.entities.AiUsageEvent.create, name).not.toHaveBeenCalled();
    }
  });
});

describe('training-plan evidence and responsible model spend', () => {
  it('uses a conservative introductory baseline when workouts cannot establish an athlete-specific volume',async()=>{
    const base44=fixture(owner);
    base44.asServiceRole.entities.DailyMetrics.filter.mockResolvedValue([
      {athlete_id:athleteId,date:'2020-01-01',readiness_score:95},
    ]);
    const response=await invoke('generateTrainingPlan',base44,{athlete_id:athleteId});
    expect(response.status).toBe(200);
    const body=await response.json();
    expect(body.evidence_summary).toMatchObject({
      state:'observational_only',baseline:'unverified_history',
      safety:{auto_progression:'not_authorized',user_approval_required:true},
    });
    expect(body.training_plan.tier).toBe('conservative');
    expect(body.periodization.guardrails.baseline_weekly_minutes).toBe(90);
    const prompt=base44.asServiceRole.integrations.Core.InvokeLLM.mock.calls[0][0].prompt;
    expect(prompt).toContain('conservative default due to incomplete recorded history');
    expect(prompt).toContain('Holistic readiness observation: not established for this plan');
    expect(prompt).toContain('not measured fitness');
    expect(base44.asServiceRole.entities.AiUsageEvent.create).toHaveBeenCalledOnce();
  });
  it('uses six weeks of owned recorded sessions to set the deterministic draft baseline',async()=>{
    const base44=fixture(owner);
    const today=new Date().toISOString().slice(0,10);
    const date=(age)=>new Date(Date.parse(today+'T00:00:00Z')-age*86400000)
      .toISOString().slice(0,10);
    const sessions=[0,2,7,9,14,16,21,23,28,30,35,37].map((age,i)=>({
      id:'w-'+i,athlete_id:athleteId,date:date(age),sport:i%2?'cycling':'running',
      duration_minutes:60,source_provider:'garmin',provider_activity_id:'g-'+i,
    }));
    base44.asServiceRole.entities.WorkoutSession.filter.mockImplementation(
      async (_q,_sort,size,offset)=>sessions.slice(offset,offset+size));
    const response=await invoke('generateTrainingPlan',base44,{athlete_id:athleteId});
    expect(response.status).toBe(200);
    const body=await response.json();
    expect(body.evidence_summary.baseline).toBe('observed_history');
    expect(body.evidence_summary.recorded_sports.running.recorded_sessions).toBe(6);
    expect(body.evidence_summary.recorded_sports.cycling.recorded_sessions).toBe(6);
    expect(body.periodization.guardrails.baseline_weekly_minutes).toBe(120);
    expect(base44.asServiceRole.integrations.Core.InvokeLLM).toHaveBeenCalled();
    expect(body.training_plan.status).toBe('draft');
  });
  it('refuses a partial 2000-row recent history before AI spend, even when subscribed',async()=>{
    const base44=fixture(owner);
    const today=new Date().toISOString().slice(0,10);
    const rows=Array.from({length:2000},(_,i)=>({
      id:'workout-'+i,athlete_id:athleteId,date:today,sport:'cycling',
      duration_minutes:35,source_provider:'garmin',provider_activity_id:'garmin-'+i,
    }));
    base44.asServiceRole.entities.WorkoutSession.filter.mockImplementation(
      async (_query,_sort,size,offset)=>rows.slice(offset,offset+size));
    const response=await invoke('generateTrainingPlan',base44,{athlete_id:athleteId});
    expect(response.status).toBe(503);
    expect(base44.asServiceRole.entities.AiUsageEvent.create).not.toHaveBeenCalled();
    expect(base44.asServiceRole.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
    expect(base44.asServiceRole.entities.TrainingPlan.create).not.toHaveBeenCalled();
  });
  it('refuses a foreign row on page two, before any model spend or plan write',async()=>{
    const base44=fixture(owner);
    const today=new Date().toISOString().slice(0,10);
    const rows=Array.from({length:251},(_,i)=>({
      id:'workout-'+i,athlete_id:i===250?'foreign':athleteId,date:today,
      sport:'running',duration_minutes:30,
    }));
    base44.asServiceRole.entities.WorkoutSession.filter.mockImplementation(
      async (_query,_sort,size,offset)=>rows.slice(offset,offset+size));
    const response=await invoke('generateTrainingPlan',base44,{athlete_id:athleteId});
    expect(response.status).toBe(503);
    expect(base44.asServiceRole.entities.AiUsageEvent.create).not.toHaveBeenCalled();
    expect(base44.asServiceRole.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
  });
});

describe.each(functions)('%s authorization', (name, payload) => {
  it.each([
    ['owner', owner, null],
    ['approved coach', coach, authorized],
  ])('allows the %s', async (_role, user, grant) => {
    const base44 = fixture(user, grant);
    expect((await invoke(name, base44, payload)).status).toBe(200);
  });

  it.each([
    ['anonymous', null, null, 401],
    ['unrelated athlete', { ...unrelated, athlete_profile_id: athleteId, data: { coached_athletes: [athleteId] } }, null, 404],
    ['unassigned coach', otherCoach, authorized, 404],
    ['legacy unapproved coach', coach, { ...authorized, authorization_source: undefined }, 404],
    ['revoked coach', coach, { ...authorized, status: 'archived' }, 404],
  ])('denies the %s before protected reads, cost or mutation', async (_role, user, grant, expected) => {
    const base44 = fixture(user, grant);
    const result = await invoke(name, base44, payload);
    expect(result.status).toBe(expected);
    const { entities } = base44.asServiceRole;
    expect(entities.Subscription.filter).not.toHaveBeenCalled();
    expect(entities.WorkoutSession.filter).not.toHaveBeenCalled();
    expect(entities.TrainingPlanSession.filter).not.toHaveBeenCalled();
    expect(entities.AthleteProfile.update).not.toHaveBeenCalled();
    expect(entities.TrainingPlan.create).not.toHaveBeenCalled();
    expect(entities.TrainingPlan.update).not.toHaveBeenCalled();
    expect(entities.TrainingPlanSession.bulkCreate).not.toHaveBeenCalled();
    expect(entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
    // AI spend must not be claimed or billed for a caller who failed authorization.
    expect(base44.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
    expect(base44.asServiceRole.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
    expect(entities.AiUsageEvent.create).not.toHaveBeenCalled();
    expect(base44.asServiceRole.connectors.getConnection).not.toHaveBeenCalled();
    if (!user) expect(entities.AthleteProfile.get).not.toHaveBeenCalled();
  });
});

describe('explicit consented athlete RPE in plan proposal previews',()=>{
  const session={id:'rpe-pending',athlete_id:athleteId,
    date:new Date(Date.now()+86400000).toISOString().slice(0,10),
    sport:'running',status:'pending',prescribed_duration_minutes:45,prescribed_intensity_zone:'Z2'};
  const reflection={id:'rpe-1',workout_id:'rpe-workout',athlete_id:athleteId,
    user_id:owner.id,perceived_effort:8,note:'sensitive private note NEVER sent'};
  const setup=()=>{
    const app=fixture(owner);
    app.asServiceRole.entities.TrainingPlanSession.filter.mockResolvedValue([session]);
    app.asServiceRole.entities.WorkoutSession.get.mockResolvedValue({
      id:'rpe-workout',athlete_id:athleteId,date:day,sport:'running'});
    app.asServiceRole.entities.AthleteSessionReflection.filter.mockResolvedValue([reflection]);
    return app;
  };
  it('does not load the reflection without an explicit, matching opt-in',async()=>{
    const app=setup();
    const res=await invoke('requestMicroadjustment',app,{athlete_id:athleteId,mode:'preview'});
    expect(res.status).toBe(200);
    expect(app.asServiceRole.entities.AthleteSessionReflection.filter).not.toHaveBeenCalled();
    const prompt=app.integrations.Core.InvokeLLM.mock.calls[0][0].prompt;
    expect(prompt).toContain('CONSENTED ATHLETE RPE');
    expect(prompt).toContain('not provided');
    expect(prompt).not.toContain('sensitive private note NEVER sent');
    expect(app.asServiceRole.entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
  });
  it('feeds only the persisted, owned rating into one read-only model preview',async()=>{
    const app=setup();
    const res=await invoke('requestMicroadjustment',app,{
      athlete_id:athleteId,mode:'preview',
      reflection_workout_id:'rpe-workout',consent_to_rpe:true,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success:true,mode:'preview',approval_available:false,
      reflection_rpe_included:true,reflection_notes_excluded:true,
    });
    expect(app.asServiceRole.entities.AthleteSessionReflection.filter).toHaveBeenCalledWith({
      workout_id:'rpe-workout',athlete_id:athleteId,user_id:owner.id,
    },'-created_date',2);
    const prompt=app.integrations.Core.InvokeLLM.mock.calls[0][0].prompt;
    expect(prompt).toContain('"perceived_effort":8');
    expect(prompt).not.toContain('sensitive private note NEVER sent');
    expect(app.asServiceRole.entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
  });
  it('rejects missing consent, client supplied RPE and approve-mode reflection injection',async()=>{
    const app=setup();
    for(const input of [
      {reflection_workout_id:'rpe-workout'},
      {reflection_workout_id:'rpe-workout',consent_to_rpe:false},
      {reflection_workout_id:'rpe-workout',consent_to_rpe:true,perceived_effort:10},
      {reflection_workout_id:'rpe-workout',consent_to_rpe:true,private_note:'steal'},
    ]){
      expect((await invoke('requestMicroadjustment',app,{athlete_id:athleteId,mode:'preview',...input})).status).toBe(400);
    }
    expect((await invoke('requestMicroadjustment',app,{
      athlete_id:athleteId,mode:'approve',approved_adjustments:[],
      reflection_workout_id:'rpe-workout',consent_to_rpe:true,
    })).status).toBe(400);
    expect(app.asServiceRole.entities.AthleteSessionReflection.filter).not.toHaveBeenCalled();
    expect(app.asServiceRole.entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
  });
  it('rejects mismatched workout/reflection identities without model or plan changes',async()=>{
    const app=setup();
    app.asServiceRole.entities.WorkoutSession.get.mockResolvedValueOnce({
      id:'rpe-workout',athlete_id:'foreign',date:day,sport:'running'});
    expect((await invoke('requestMicroadjustment',app,{
      athlete_id:athleteId,mode:'preview',
      reflection_workout_id:'rpe-workout',consent_to_rpe:true,
    })).status).toBe(404);
    app.asServiceRole.entities.AthleteSessionReflection.filter.mockResolvedValueOnce([
      {...reflection,user_id:'foreign'}]);
    expect((await invoke('requestMicroadjustment',app,{
      athlete_id:athleteId,mode:'preview',
      reflection_workout_id:'rpe-workout',consent_to_rpe:true,
    })).status).toBe(503);
    expect(app.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
    expect(app.asServiceRole.entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
  });
});

describe('microadjustment evidence connectivity',()=>{
  const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
  const today=new Date().toISOString().slice(0,10);
  const workouts=Array.from({length:501},(_,i)=>({
    id:'ride-'+i,athlete_id:athleteId,date:today,sport:'cycling',
    duration_minutes:45,source_provider:'garmin',provider_activity_id:'ride-'+i,
  }));
  const session={id:'pending-one',athlete_id:athleteId,date:tomorrow,
    sport:'cycling',status:'pending',prescribed_duration_minutes:60,prescribed_intensity_zone:'Z2'};
  it('accepts a complete 501-session athlete history for a preview, without writing the plan',async()=>{
    const app=fixture(owner);
    app.asServiceRole.entities.TrainingPlanSession.filter.mockResolvedValue([session]);
    app.asServiceRole.entities.WorkoutSession.filter.mockImplementation(
      async(_scope,_order,size,offset)=>workouts.slice(offset,offset+size));
    const response=await invoke('requestMicroadjustment',app,{athlete_id:athleteId,mode:'preview'});
    expect(response.status).toBe(200);
    expect(app.asServiceRole.entities.WorkoutSession.filter.mock.calls.map(call=>call[3]))
      .toEqual([0,250,500]);
    expect(app.asServiceRole.entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
  });
  it('fails closed if page three contains another athlete before model or write',async()=>{
    const app=fixture(owner);
    app.asServiceRole.entities.TrainingPlanSession.filter.mockResolvedValue([session]);
    const foreign=workouts.map((r,i)=>i===500?{...r,athlete_id:'other-athlete'}:r);
    app.asServiceRole.entities.WorkoutSession.filter.mockImplementation(
      async(_scope,_order,size,offset)=>foreign.slice(offset,offset+size));
    const response=await invoke('requestMicroadjustment',app,{athlete_id:athleteId,mode:'preview'});
    expect(response.status).toBe(503);
    expect(app.asServiceRole.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
    expect(app.asServiceRole.entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
  });
});

describe('protected plan-mutation endpoints', () => {
  it('offers an owner-only read-only coaching preview when no future session exists', async () => {
    const base44 = fixture(owner);
    const response = await invoke('requestMicroadjustment', base44, {
      athlete_id: athleteId, mode: 'preview',
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      success: true, mode: 'preview', approval_available: false,
      requires_athlete_approval: true, proposed: [],
    });
    expect(base44.asServiceRole.entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
    expect(base44.asServiceRole.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
  });
  it.each([
    ['requestMicroadjustment', { athlete_id: athleteId, mode: 'approve', approved_adjustments: [] }],
    ['autoReplanOnDeviation', { session_id: 'session-fixture' }],
  ])('%s refuses direct changes without approval evidence or writes', async (name, payload) => {
    const base44 = fixture(owner);
    const response = await invoke(name, base44, payload);
    expect(response.status).toBe(409);
    expect(base44.asServiceRole.entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
    expect(base44.asServiceRole.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
    expect(base44.asServiceRole.entities.AiUsageEvent.create).not.toHaveBeenCalled();
  });
  it.each([
    ['requestMicroadjustment', { athlete_id: athleteId, mode: 'approve', approved_adjustments: [] }],
    ['autoReplanOnDeviation', { session_id: 'session-fixture' }],
  ])('%s rejects unauthenticated and unrelated athletes without writes', async (name, payload) => {
    for (const [actor, expected] of [[null, 401], [unrelated, 404]]) {
      const base44 = fixture(actor);
      const response = await invoke(name, base44, payload);
      expect(response.status).toBe(expected);
      expect(base44.asServiceRole.entities.TrainingPlanSession.bulkUpdate).not.toHaveBeenCalled();
      expect(base44.asServiceRole.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
    }
  });
});

describe('public endpoint protections', () => {
  it.each(['inviteAthlete', 'acceptInvite', 'logBetaFeedback', 'logErrorToAirtable'])('requires an authenticated user for %s', async name => {
    const base44 = fixture(null);
    expect((await invoke(name, base44, { message: 'test' })).status).toBe(401);
    expect(base44.asServiceRole.entities.BetaFeedback.create).not.toHaveBeenCalled();
    expect(base44.asServiceRole.connectors.getConnection).not.toHaveBeenCalled();
  });

  it.each(['inviteAthlete', 'acceptInvite'])('retires unused stub %s', async name => {
    expect((await invoke(name, fixture(owner), {})).status).toBe(410);
  });

  it('rejects invalid or over-limit feedback and stamps valid submissions with the session identity', async () => {
    const base44 = fixture(owner);
    const feedback = base44.asServiceRole.entities.BetaFeedback;
    expect((await invoke('logBetaFeedback', base44, { feedback_type: 'bug', message: {} })).status).toBe(400);
    expect((await invoke('logBetaFeedback', base44, { feedback_type: 'bug', message: 'é'.repeat(9000) })).status).toBe(400);
    expect((await invoke('logBetaFeedback', base44, { feedback_type: 'billing', message: 'A question', created_by_id: 'other' })).status).toBe(200);
    expect(feedback.create).toHaveBeenCalledWith(expect.objectContaining({ submitted_by_user_id: owner.id, feedback_type: 'billing' }));
    feedback.filter.mockResolvedValue(Array.from({ length: 5 }, () => ({})));
    expect((await invoke('logBetaFeedback', base44, { feedback_type: 'bug', message: 'rate limit' })).status).toBe(429);
    expect(feedback.create).toHaveBeenCalledTimes(1);
  });

  it('accepts authenticated diagnostics without contacting Airtable', async () => {
    const base44 = fixture(owner);
    expect((await invoke('logErrorToAirtable', base44, { message: 'Error: fixture crash' })).status).toBe(200);
    expect(base44.asServiceRole.connectors.getConnection).not.toHaveBeenCalled();
  });
});

it('creates a manual session only for the authorized active plan and derives its athlete', async () => {
  const payload = { training_plan_id: draft.id, date: day, sport: 'running', prescribed_duration_minutes: 20, athlete_id: 'ignored' };
  for (const [user, expected] of [[unrelated, 404], [owner, 200]]) {
    const base44 = fixture(user);
    const { TrainingPlan, TrainingPlanSession } = base44.asServiceRole.entities;
    TrainingPlan.get.mockResolvedValue({ ...draft, status: 'active' });
    expect((await invoke('createTrainingPlanSession', base44, payload)).status).toBe(expected);
    if (expected === 404) expect(TrainingPlanSession.create).not.toHaveBeenCalled();
    else expect(TrainingPlanSession.create).toHaveBeenCalledWith(expect.objectContaining({
      athlete_id: athleteId, training_plan_id: draft.id, status: 'pending',
    }));
  }
});