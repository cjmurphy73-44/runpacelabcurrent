import { describe, expect, it, vi } from 'vitest';
import { runPostWorkoutEvaluation } from '../../base44/shared/postWorkoutAI';

vi.mock('../../base44/shared/pushNotifications', () => ({ sendAthletePush: vi.fn(async () => {}) }));
vi.mock('../../base44/shared/athleteState', () => ({
  buildAthleteStateSummary: vi.fn(async () => ({ athlete_id: 'private-athlete', load_state: { ctl: 22 } })),
}));

function client(response: Record<string, unknown>) {
  const InvokeLLM = vi.fn(async () => response);
  const entities = {
    WorkoutSession: { get: vi.fn(async () => ({ id: 'workout', athlete_id: 'private-athlete' })), update: vi.fn() },
    WorkoutFeedback: {
      filter: vi.fn(async () => []),
      create: vi.fn(async (data: any) => ({ ...data, id: 'feedback-id' })),
    },
    CoachMessage: { create: vi.fn(async () => ({ id: 'coach-message' })) },
    AiUsageEvent: {
      filter: vi.fn(async () => []),
      create: vi.fn(async (data: any) => ({ ...data, id: 'usage-id' })),
    },
  };
  return { asServiceRole: { integrations: { Core: { InvokeLLM } }, entities } };
}

const workout = { id: 'workout', athlete_id: 'private-athlete', sport: 'running', duration_minutes: 40 };

describe('evidence-led post-workout coaching', () => {
  it('persists the verdict, observations and cited next steps', async () => {
    const base44 = client({
      intensity: 'easy',
      feedback: 'Steady aerobic running.',
      verdict: 'A steady aerobic run at an even effort.',
      went_well: ['Average HR held at 142 bpm.', '   ', 7],
      attention: ['No cadence data was recorded.'],
      next_steps: [
        { action: 'Repeat a similar easy run this week.', basis: 'Average HR 142 bpm over 40 min', kind: 'observation' },
        { action: 'Add a cadence check next time.', basis: 'Cadence not recorded', kind: 'inference' },
        { action: 'Third step is dropped.', basis: 'Basis' },
        { basis: 'No action, dropped' },
      ],
      highlights: ['Even effort'],
    });

    const result: any = await runPostWorkoutEvaluation(base44, workout.id, workout.athlete_id, workout);

    expect(result.feedback.verdict).toBe('A steady aerobic run at an even effort.');
    expect(result.feedback.went_well).toEqual(['Average HR held at 142 bpm.']);
    expect(result.feedback.attention).toEqual(['No cadence data was recorded.']);
    expect(result.feedback.next_steps).toHaveLength(2);
    expect(result.feedback.next_steps[0]).toMatchObject({ kind: 'observation', basis: 'Average HR 142 bpm over 40 min' });
    expect(result.feedback.next_steps[1]).toMatchObject({ kind: 'inference' });
  });

  it('asks for evidence-cited steps and keeps the medical boundaries', async () => {
    const base44 = client({ intensity: 'easy', feedback: 'Steady aerobic running.' });
    await runPostWorkoutEvaluation(base44, workout.id, workout.athlete_id, workout);
    const prompt = base44.asServiceRole.integrations.Core.InvokeLLM.mock.calls[0][0].prompt;

    expect(prompt).toContain('"basis"');
    expect(prompt).toContain('"kind"');
    expect(prompt).toContain('proportionate');
    expect(prompt).toContain('no medical diagnosis');
    expect(prompt).toContain('injury prediction');
    expect(prompt).not.toContain('no automatic coaching prescription');
  });

  it('omits structured fields the model did not return, leaving legacy rendering intact', async () => {
    const base44 = client({ intensity: 'easy', feedback: 'Only saved prose.' });
    const result: any = await runPostWorkoutEvaluation(base44, workout.id, workout.athlete_id, workout);
    expect(result.feedback.verdict).toBeUndefined();
    expect(result.feedback.went_well).toBeUndefined();
    expect(result.feedback.next_steps).toBeUndefined();
    expect(result.feedback.feedback).toBe('Only saved prose.');
  });
});