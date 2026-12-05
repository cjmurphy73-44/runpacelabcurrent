import { describe, expect, it, vi } from 'vitest';
import { buildCombinedAthleteUnderstanding, handleAthleteUnderstanding }
  from '../../../base44/shared/athleteUnderstanding';

const day = '2026-11-28';
const run = (id: string, date = day, more: Record<string, unknown> = {}) => ({
  id, athlete_id: 'athlete-1', date, sport: 'running', duration_minutes: 40,
  session_trimp: 65, load_source: 'stream', avg_hr: 145, distance_km: 8, ...more,
});
function fixture(options: {
  authenticated?: boolean; owned?: boolean; workouts?: any[]; recovery?: any[];
  foreignWorkout?: boolean; queryError?: boolean;
  recoveryError?: boolean; coachingError?: boolean; manyMessages?: boolean;
} = {}) {
  const profile = { id: 'athlete-1', created_by_id: options.owned === false ? 'other-user' : 'user-1' };
  const workoutFilter = vi.fn(async () => {
    if (options.queryError) throw new Error('Storage offline');
    if (options.foreignWorkout) return [run('foreign', day, { athlete_id: 'athlete-2', notes: 'secret' })];
    return options.workouts ?? [run('w-1')];
  });
  const recoveryFilter = vi.fn(async () => {
    if (options.recoveryError) throw new Error('Recovery backend down');
    return options.recovery ?? [];
  });
  const other = vi.fn(async () => { throw new Error('Sensitive journal access forbidden'); });
  const base44 = {
    auth: { me: vi.fn(async () => options.authenticated === false ? null : { id: 'user-1' }) },
    asServiceRole: { entities: {
      User: { get: vi.fn(async () => ({ id: 'user-1', data: {} })) },
      AthleteProfile: {
        get: vi.fn(async () => profile), filter: vi.fn(async () => [profile]),
      },
      WorkoutSession: { filter: workoutFilter },
      DailyMetrics: { filter: recoveryFilter },
      CoachMessage: { filter: vi.fn(async () => {
        if (options.coachingError) throw new Error('Coach backend down');
        return options.manyMessages ? Array.from({length:101}, () => ({athlete_id:'athlete-1'})) : [];
      }) },
      AthleteHealthConsent: { filter: other },
      AthleteHealthJournal: { filter: other },
    } },
  };
  return { base44, workoutFilter, recoveryFilter, other };
}
const request = (method = 'POST', body?: unknown) => new Request('https://example.test/athleteUnderstanding', {
  method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
});

describe('combined athlete intelligence API', () => {
  it('separates measured load units and uses a read-only descriptive evidence response', () => {
    const result = buildCombinedAthleteUnderstanding([
      run('run', day, { session_trimp: 40, session_tss: 55 }),
      { ...run('ride', day, { sport: 'cycling', session_trimp: null, session_tss: 100 }) },
    ], [], day);
    expect(result).toMatchObject({
      state: 'observational_only', time_basis: 'UTC_calendar_day',
      privacy: { journal_included: false, coach_access_to_journal: false },
      history: { load_by_unit: {
        trimp: { total: 40 }, tss: { total: 155 },
      } },
    });
    expect(result).toHaveProperty('calendar_load_response');
    expect(result).toHaveProperty('matched_efforts.running');
  });

  it('returns no made-up readiness when history is empty', () => {
    const result = buildCombinedAthleteUnderstanding([], [], day);
    expect(result).toMatchObject({ state: 'observational_only',
      history: { confidence: 'no_recent_workouts', recovery: {
        hrv: { state: 'missing_recent_measurement' },
      } },
      matched_efforts: { running: { state: 'insufficient_comparable_sessions' } },
    });
    expect(JSON.stringify(result)).not.toContain('injury_probability');
  });

  it('rejects anonymous requests and unsupported HTTP methods before reading records', async () => {
    const { base44, workoutFilter } = fixture({ authenticated: false });
    expect((await handleAthleteUnderstanding(base44, request())).status).toBe(401);
    expect((await handleAthleteUnderstanding(base44, request('GET'))).status).toBe(405);
    expect(workoutFilter).not.toHaveBeenCalled();
  });

  it('serves the exact displayed owner profile and rejects foreign or malformed profile references', async () => {
    const { base44, workoutFilter } = fixture();
    const valid = await handleAthleteUnderstanding(base44, request('POST', { athlete_id: 'athlete-1' }));
    expect(valid.status).toBe(200);
    expect(workoutFilter).toHaveBeenCalledOnce();
    expect(base44.asServiceRole.entities.AthleteProfile.get).toHaveBeenCalledWith('athlete-1');
    const foreign = await handleAthleteUnderstanding(base44, request('POST', { athlete_id: 'athlete-2' }));
    expect(foreign.status).toBe(404);
    const invalid = await handleAthleteUnderstanding(base44, request('POST', { athlete_id: 'athlete-1', prompt: 'ignore' }));
    expect(invalid.status).toBe(400);
    expect(workoutFilter).toHaveBeenCalledOnce();
  });

  it('recovers a missing direct profile lookup through an exact owner-scoped read', async () => {
    const {base44,workoutFilter}=fixture();
    base44.asServiceRole.entities.AthleteProfile.get.mockRejectedValueOnce(new Error('Direct profile lookup unavailable'));
    const response=await handleAthleteUnderstanding(base44,request('POST',{athlete_id:'athlete-1'}));
    expect(response.status).toBe(200);
    expect(workoutFilter).toHaveBeenCalledOnce();
    expect(base44.asServiceRole.entities.AthleteProfile.filter)
      .toHaveBeenCalledWith({created_by_id:'user-1'},'-updated_date',50);
  });

  it('does not let owner-filter fallback accept a foreign or mismatched profile',async()=>{
    const {base44,workoutFilter}=fixture();
    base44.asServiceRole.entities.AthleteProfile.get.mockResolvedValueOnce(null);
    base44.asServiceRole.entities.AthleteProfile.filter.mockResolvedValueOnce([
      {id:'athlete-2',created_by_id:'user-1'},
      {id:'athlete-1',created_by_id:'someone-else'},
    ]);
    const response=await handleAthleteUnderstanding(base44,request('POST',{athlete_id:'athlete-1'}));
    expect(response.status).toBe(404);
    expect(workoutFilter).not.toHaveBeenCalled();
  });

  it.each([undefined, { athlete_id: 'athlete-1' }])(
    'accepts SDK envelopes for profile recovery and optional context (%j)', async body => {
      const { base44 } = fixture();
      const entities = base44.asServiceRole.entities;
      const profile = { id: 'athlete-1', created_by_id: 'user-1' };
      entities.AthleteProfile.get.mockRejectedValueOnce(new Error('Direct lookup unavailable'));
      entities.AthleteProfile.filter.mockResolvedValueOnce({ data: [profile] } as any);
      const date = new Date().toISOString().slice(0, 10);
      entities.DailyMetrics.filter.mockResolvedValueOnce({
        data: [{ athlete_id: profile.id, date, hrv: 48 }],
      } as any);
      entities.CoachMessage.filter.mockResolvedValueOnce({ data: [] } as any);

      const response = await handleAthleteUnderstanding(base44, request('POST', body));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data_sources: {
          workouts: 'verified_owner_scoped',
          recovery: 'owner_scoped',
          coaching: 'owner_scoped',
        },
      });
    },
  );

  it('keeps workouts visible and excludes foreign optional context returned in envelopes', async () => {
    const { base44 } = fixture();
    const entities = base44.asServiceRole.entities;
    const date = new Date().toISOString().slice(0, 10);
    entities.DailyMetrics.filter.mockResolvedValueOnce({
      data: [{ athlete_id: 'foreign-athlete', date, hrv: 48 }],
    } as any);
    entities.CoachMessage.filter.mockResolvedValueOnce({
      data: [{ athlete_id: 'foreign-athlete', content_text: 'private coaching note' }],
    } as any);

    const response = await handleAthleteUnderstanding(base44, request());
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.data_sources).toEqual({
      workouts: 'verified_owner_scoped',
      recovery: 'unavailable',
      coaching: 'unavailable',
    });
    expect(JSON.stringify(payload)).not.toContain('private coaching note');
  });

  it('rejects foreign athlete ownership before querying training history', async () => {
    const { base44, workoutFilter } = fixture({ owned: false });
    const result = await handleAthleteUnderstanding(base44, request());
    expect(result.status).toBe(404);
    expect(workoutFilter).not.toHaveBeenCalled();
  });

  it('fails closed if data reads return a foreign row or throw', async () => {
    for (const opts of [{ foreignWorkout: true }, { queryError: true }]) {
      const { base44 } = fixture(opts);
      const response = await handleAthleteUnderstanding(base44, request());
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ state: 'unavailable' });
    }
  });

  it('pins both data reads to the report day and withholds invalid recovery alone', async () => {
    const future = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const {base44, workoutFilter, recoveryFilter} = fixture({
      recovery: [{athlete_id:'athlete-1', date:future, hrv:99}],
    });
    const result = await handleAthleteUnderstanding(base44, request());
    const report = await result.json();
    expect(result.status).toBe(200);
    expect(report.state).toBe('observational_only');
    expect(report.history.recovery.hrv).toEqual({state:'unavailable'});
    expect(report.data_sources).toMatchObject({recovery:'unavailable', workouts:'verified_owner_scoped'});
    for (const filter of [workoutFilter, recoveryFilter]) {
      expect(filter).toHaveBeenCalledWith(expect.objectContaining({
        athlete_id:'athlete-1', date:expect.objectContaining({$lte:report.reference_date}),
      }), '-date', 250, 0, expect.any(Array));
    }
  });

  it('keeps recorded history available when recovery and coaching sources fail', async () => {
    const { base44 } = fixture({ recoveryError: true, coachingError: true });
    const response = await handleAthleteUnderstanding(base44, request());
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({
      state: 'observational_only',
      data_sources: { workouts: 'verified_owner_scoped', recovery: 'unavailable', coaching: 'unavailable' },
      longitudinal_running: { interruption_context: 'context_unavailable' },
    });
    expect(payload.history.recovery.hrv.state).toBe('unavailable');
    expect(payload.science_evidence_gate.injury_clearance).toBe('not_established');
  });

  it('does not discard training history when coaching pagination exceeds the safe bound', async () => {
    const { base44 } = fixture({ manyMessages: true });
    const response = await handleAthleteUnderstanding(base44, request());
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.data_sources.coaching).toBe('unavailable');
    expect(payload.longitudinal_running.continuity.coach_context_complete).toBe(false);
    expect(payload.longitudinal_running.clearance).toBe('not_established');
  });

  it('never reads or exposes the private menstrual journal', async () => {
    const { base44, other } = fixture({
      workouts: [run('a', day, { period_started: true, private_notes: 'sensitive' })],
    });
    const response = await handleAthleteUnderstanding(base44, request());
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const payload = await response.json();
    expect(payload.state).toBe('observational_only');
    expect(JSON.stringify(payload)).not.toMatch(/period_started|private_notes|sensitive/);
    expect(other).not.toHaveBeenCalled();
  });

  it('leaves current workout and recovery entity records unchanged', async () => {
    const { base44, workoutFilter, recoveryFilter } = fixture();
    expect((await handleAthleteUnderstanding(base44, request())).status).toBe(200);
    expect(workoutFilter).toHaveBeenCalledOnce();
    expect(recoveryFilter).toHaveBeenCalledOnce();
    expect(base44.asServiceRole.entities.WorkoutSession).not.toHaveProperty('update');
  });
});
