import { describe, expect, it, vi } from 'vitest';
import { runPostWorkoutEvaluation } from '../../../base44/shared/postWorkoutAI';
import { buildAthleteStateSummary } from '../../../base44/shared/athleteState';
import { sendAthletePush } from '../../../base44/shared/pushNotifications';

vi.mock('../../../base44/shared/pushNotifications', () => ({ sendAthletePush: vi.fn(async () => {}) }));
vi.mock('../../../base44/shared/athleteState', () => ({
  buildAthleteStateSummary: vi.fn(async () => ({ athlete_id: 'private-athlete', load_state: { ctl: 15 } })),
}));

function client(saved = null) {
  let stored = saved;
  const InvokeLLM = vi.fn(async (_request: { prompt: string }) => ({ feedback: 'Steady aerobic effort.', intensity: 'easy' }));
  const entities = {
    WorkoutSession: { get: vi.fn(async () => ({ id: 'workout', athlete_id: 'private-athlete' })), update: vi.fn() },
    WorkoutFeedback: {
      filter: vi.fn(async () => stored ? [stored] : []),
      create: vi.fn(async data => (stored = { ...data, id: 'feedback-id' })),
    },
    CoachMessage: { create: vi.fn(async () => ({ id: 'coach-message' })) },
    // Durable AI spend ledger: an empty ledger lets the evaluation claim its slot.
    AiUsageEvent: {
      filter: vi.fn(async () => []),
      create: vi.fn(async (data) => ({ ...data, id: 'usage-id' })),
    },
  };
  return { asServiceRole: { integrations: { Core: { InvokeLLM } }, entities } };
}

describe('post-workout AI evaluation reuse', () => {
  it('returns a saved result before querying load or calling the model', async () => {
    const saved = { id: 'feedback-id', status: 'complete', feedback: 'Previously saved coaching.' };
    const base44 = client(saved);
    expect(await runPostWorkoutEvaluation(base44, 'workout', 'private-athlete')).toMatchObject({ success: true, feedback: saved });
    expect(buildAthleteStateSummary).not.toHaveBeenCalled();
    expect(base44.asServiceRole.integrations.Core.InvokeLLM).not.toHaveBeenCalled();
  });

  it('coalesces concurrent calls, removes private identifiers from the prompt, and sends one notification', async () => {
    const base44 = client();
    const evaluate = () => runPostWorkoutEvaluation(base44, 'workout', 'private-athlete');
    const [first, second] = await Promise.all([evaluate(), evaluate()]);
    expect(first).toEqual(second);
    expect(await evaluate()).toMatchObject({ success: true, feedback: { id: 'feedback-id' } });
    const model = base44.asServiceRole.integrations.Core.InvokeLLM;
    expect(model).toHaveBeenCalledTimes(1);
    expect(model.mock.calls[0][0].prompt).toContain('"ctl":15');
    expect(model.mock.calls[0][0].prompt).not.toContain('private-athlete');
    expect(sendAthletePush).toHaveBeenCalledTimes(1);
  });

  it('does not fabricate an intensity classification from a summary-only workout',async()=>{
    const base44=client();
    const workout={id:'workout',athlete_id:'private-athlete',sport:'cycling',
      duration_minutes:60,distance_km:24,avg_hr:null,session_trimp:40,
      load_source:'summary',load_coverage_pct:0};
    const result=await runPostWorkoutEvaluation(base44,workout.id,workout.athlete_id,workout);
    expect(result.feedback.intensity).toBeUndefined();
    const prompt=base44.asServiceRole.integrations.Core.InvokeLLM.mock.calls[0][0].prompt;
    expect(prompt).toContain('estimated from session-average heart rate, not measured time in zone');
    expect(prompt).toContain('Cycling power-only files cannot establish HR intensity');
    expect(prompt).toContain('Avg HR: not recorded');
    expect(prompt).not.toContain('undefined');
  });
  it('permits tentative classification only with reported adequate HR stream coverage',async()=>{
    const base44=client();
    const workout={id:'workout',athlete_id:'private-athlete',sport:'running',
      duration_minutes:50,avg_hr:142,session_trimp:60,
      load_source:'stream',load_coverage_pct:95};
    const result=await runPostWorkoutEvaluation(base44,workout.id,workout.athlete_id,workout);
    expect(result.feedback.intensity).toBe('easy');
    const prompt=base44.asServiceRole.integrations.Core.InvokeLLM.mock.calls[0][0].prompt;
    expect(prompt).toContain('95% HR coverage; original archival readback unverified');
  });
  it('uses the attached recording as the evidence key and reuses the resulting insight', async () => {
    const sha256 = 'a'.repeat(64);
    const workout = { id: 'workout', athlete_id: 'private-athlete', original_recording_sha256: sha256 };
    const base44 = client();
    const evaluate = () => runPostWorkoutEvaluation(base44, workout.id, workout.athlete_id, workout);
    const first = await evaluate();
    expect(first.feedback).toMatchObject({ input_recording_sha256: sha256, status: 'complete' });
    await evaluate();
    expect(base44.asServiceRole.entities.WorkoutFeedback.filter).toHaveBeenCalledWith(
      { athlete_id: 'private-athlete', workout_id: 'workout', input_recording_sha256: sha256 }, '-created_date', 1,
    );
    expect(base44.asServiceRole.entities.WorkoutSession.get).not.toHaveBeenCalled();
    expect(base44.asServiceRole.integrations.Core.InvokeLLM).toHaveBeenCalledTimes(1);
    expect(base44.asServiceRole.integrations.Core.InvokeLLM.mock.calls[0][0].prompt).not.toContain(sha256);
  });
});