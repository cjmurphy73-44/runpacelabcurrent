// base44/shared/postWorkoutAI.ts
// Post-workout AI evaluation logic, extracted so both the authed HTTP wrapper
// (client retry) and the external-webhook path (service role, no user) share one
// implementation. Takes a base44 client and runs entity writes + LLM against it.

import { sendAthletePush } from './pushNotifications.ts';
import { buildAthleteStateSummary } from './athleteState.ts';
import { claimAiAllowance } from './aiGuard.ts';
import { env } from './oauth.ts';

const MAX_LLM_ATTEMPTS = 2;
const FALLBACK_BACKOFF_MS = 800;
const activeEvaluations = new Map<string, ReturnType<typeof evaluateWorkout>>();

export function automaticWorkoutInsightsEnabled() {
  return env('POST_WORKOUT_AI_AUTOMATIC') === 'enabled';
}

const EVAL_SCHEMA = {
  type: 'object',
  properties: {
    intensity: { type: 'string', enum: ['easy', 'moderate', 'hard', 'very_hard'] },
    verdict: { type: 'string' },
    feedback: { type: 'string' },
    went_well: { type: 'array', items: { type: 'string' } },
    attention: { type: 'array', items: { type: 'string' } },
    next_steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          action: { type: 'string' },
          basis: { type: 'string' },
          kind: { type: 'string', enum: ['observation', 'inference'] },
        },
        required: ['action', 'basis'],
      },
    },
    highlights: { type: 'array', items: { type: 'string' } },
  },
  required: ['intensity', 'feedback'],
};

// Bounded, trimmed strings only. Anything the model did not supply is omitted
// rather than stored as an empty or invented field.
const cleanStrings = (value: unknown, max: number): string[] => Array.isArray(value)
  ? value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
      .map((item) => item.trim().slice(0, 400)).slice(0, max)
  : [];

const cleanSteps = (value: unknown) => Array.isArray(value)
  ? value.map((step: any) => {
      const action = typeof step?.action === 'string' && step.action.trim()
        ? step.action.trim().slice(0, 240) : null;
      if (!action) return null;
      const basis = typeof step?.basis === 'string' && step.basis.trim()
        ? step.basis.trim().slice(0, 240) : null;
      return {
        action,
        ...(basis ? { basis } : {}),
        ...(step?.kind === 'observation' || step?.kind === 'inference' ? { kind: step.kind } : {}),
      };
    }).filter(Boolean).slice(0, 2)
  : [];

function buildPrompt(workout: any, stateSummary: any) {
  const { athlete_id: _athleteId, ...trainingState } = stateSummary ?? {};
  const stateBlock = stateSummary
    ? `\nDeterministic training state, computed in code. Use its provenance and gaps. Do not recompute or contradict it.\n${JSON.stringify(trainingState)}\n`
    : '';
  const validHrCoverage = workout.load_source === 'stream' &&
    typeof workout.load_coverage_pct === 'number' &&
    Number.isFinite(workout.load_coverage_pct) && workout.load_coverage_pct >= 80 &&
    workout.load_coverage_pct <= 100;
  const loadBasis = validHrCoverage
    ? `reported integrated heart-rate samples (${workout.load_coverage_pct}% HR coverage; original archival readback unverified)`
    : workout.load_source === 'summary' && workout.session_trimp > 0
      ? 'estimated from session-average heart rate, not measured time in zone'
      : 'heart-rate load evidence unavailable';
  const recorded = (v: unknown, unit: string) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? `${v} ${unit}` : 'not recorded';
  return `Analyze this workout session:
      Sport: ${workout.sport}
      Duration: ${recorded(workout.duration_minutes, 'min')}
      Distance: ${recorded(workout.distance_km, 'km')}
      Avg HR: ${recorded(workout.avg_hr, 'bpm')}
      Max HR: ${recorded(workout.max_hr, 'bpm')}
      TRIMP: ${recorded(workout.session_trimp, 'TRIMP')}
      Load provenance: ${loadBasis}
      Measurement rules: A provider summary is not a recorded HR-zone distribution. Cycling power-only files cannot establish HR intensity. A stored original-file SHA or provider ID does not prove archival readback. Do not invent heart-rate zones, exact physiological effects, race readiness, or training prescriptions where verified evidence is missing.
      ${stateBlock}
      Provide a JSON object with:
      - "intensity": one of "easy" | "moderate" | "hard" | "very_hard". This is a tentative session-description category, not verified physiological intensity; when measurements cannot support intensity, say so explicitly in the verdict.
      - "verdict": one or two sentences on what this session shows, resting only on the measurements above and the deterministic training state.
      - "feedback": 2-3 concise evidence-bound observations.
      - "went_well": up to 3 short strings, each naming the recorded measurement it rests on.
      - "attention": up to 3 short strings for what is uncertain or worth watching. When the data a claim would need is missing, say what is missing instead of filling it in.
      - "next_steps": 1-2 proportionate, actionable training steps. Each step needs "action", "basis" naming the specific session measurement or training-state field it follows from, and "kind": "observation" when it follows directly from a recorded value or "inference" when it is a judgement drawn from that evidence.
      - "highlights": array of 2-4 short bullet strings of the key insights.
      Coaching boundaries: no medical diagnosis, no injury prediction or injury claim, no medication or recovery-time medical advice, and no promised outcomes. A recommendation must be proportionate to this session and to the athlete's current training state, and must state when the evidence behind it is thin.`;
}

async function invokeWithRetry(
  base44: any,
  workout: any,
  stateSummary: any,
): Promise<any> {
  let lastErr: any = null;
  for (let attempt = 1; attempt <= MAX_LLM_ATTEMPTS; attempt++) {
    try {
      const res: any = await base44.asServiceRole.integrations.Core.InvokeLLM({
        prompt: buildPrompt(workout, stateSummary),
        response_json_schema: EVAL_SCHEMA,
      });
      if (typeof res?.feedback === 'string' && res.feedback.trim()) return res;
      throw new Error('Empty LLM response');
    } catch (e: any) {
      lastErr = e;
      const status = e?.response?.status ?? e?.status;
      if (status >= 400 && status < 500 && status !== 408) break;
      if (attempt < MAX_LLM_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, FALLBACK_BACKOFF_MS * attempt));
      }
    }
  }
  throw lastErr || new Error('LLM evaluation failed after retries');
}

async function persistFeedback(base44: any, existing: any, workout_id: string, athlete_id: string, data: any) {
  if (existing) {
    return await base44.asServiceRole.entities.WorkoutFeedback.update(existing.id, data);
  }
  return await base44.asServiceRole.entities.WorkoutFeedback.create({ workout_id, athlete_id, ...data });
}

export function runPostWorkoutEvaluation(base44: any, workout_id: string, athlete_id: string, verifiedWorkout?: any) {
  const key = JSON.stringify([athlete_id, workout_id, verifiedWorkout?.original_recording_sha256 ?? null]);
  const current = activeEvaluations.get(key);
  if (current) return current;
  const evaluation = evaluateWorkout(base44, workout_id, athlete_id, verifiedWorkout).finally(() => activeEvaluations.delete(key));
  activeEvaluations.set(key, evaluation);
  return evaluation;
}

async function evaluateWorkout(base44: any, workout_id: string, athlete_id: string, verifiedWorkout?: any) {
  const workout = verifiedWorkout ?? await base44.asServiceRole.entities.WorkoutSession.get(workout_id);
  if (!workout || workout.id !== workout_id || workout.athlete_id !== athlete_id) throw new Error('Workout not found for this athlete');
  const feedbackStore = base44.asServiceRole.entities.WorkoutFeedback;
  const recording = workout.original_recording_sha256 ? { input_recording_sha256: workout.original_recording_sha256 } : {};
  const scope = { workout_id, athlete_id, ...recording };
  // Reuse existing feedback before loading training history or calling the model.
  const [existing] = await feedbackStore.filter(scope, '-created_date', 1);
  if (existing?.status === 'complete' && existing.feedback) {
    return { success: true, feedback: existing, evaluation: null };
  }
  // Durable per-athlete cap, shared across workers. A completed evaluation is already
  // reused above, so this only bounds genuinely new model runs.
  const allowance = await claimAiAllowance(base44, {
    action: 'post_workout_evaluation',
    athleteId: athlete_id,
    userId: workout.created_by_id ?? null,
  });
  if (!allowance.ok) {
    throw Object.assign(new Error('Too many new insight requests. Try again in a few minutes.'), { status: 429 });
  }

  // Deterministic math first, prose second: every caller (upload, COROS, Garmin)
  // gets the same structured state in the prompt without wiring it individually.
  let stateSummary: any = null;
  try {
    stateSummary = await buildAthleteStateSummary(base44, workout);
  } catch (stateErr: any) {
    console.warn('AthleteStateSummary unavailable:', stateErr?.message);
  }

  let data: any;
  try {
    const aiEvaluation: any = await invokeWithRetry(base44, workout, stateSummary);
    const verdict = typeof aiEvaluation.verdict === 'string' && aiEvaluation.verdict.trim()
      ? aiEvaluation.verdict.trim().slice(0, 600) : null;
    const wentWell = cleanStrings(aiEvaluation.went_well, 4);
    const attention = cleanStrings(aiEvaluation.attention, 4);
    const nextSteps = cleanSteps(aiEvaluation.next_steps);
    data = {
      feedback: aiEvaluation.feedback.trim(),
      status: 'complete',
      ...(verdict ? { verdict } : {}),
      ...(wentWell.length ? { went_well: wentWell } : {}),
      ...(attention.length ? { attention } : {}),
      ...(nextSteps.length ? { next_steps: nextSteps } : {}),
      // Unknown HR quality is not evidence of physiological intensity.
      // Do not silently assign a moderate intensity on missing coverage.
      ...(workout.load_source === 'stream' &&
          typeof workout.load_coverage_pct === 'number' &&
          workout.load_coverage_pct >= 80 && workout.load_coverage_pct <= 100 &&
          EVAL_SCHEMA.properties.intensity.enum.includes(aiEvaluation.intensity)
          ? { intensity: aiEvaluation.intensity } : {}),
      highlights: Array.isArray(aiEvaluation.highlights) ? aiEvaluation.highlights.filter(h => typeof h === 'string').slice(0, 4) : [],
    };
  } catch (evalErr: any) {
    console.warn('postWorkoutAIEvaluation model unavailable:', evalErr?.status ?? evalErr?.response?.status ?? 'unknown');
    data = {
      feedback: "The AI coach couldn't analyse this session this time. Tap retry to try again.",
      status: 'failed',
      highlights: [] as string[],
    };
  }
  // A different worker may have completed the same job during model generation.
  // This check reduces duplicate writes and keeps a late failure from replacing a success.
  const [latest] = await feedbackStore.filter(scope, '-created_date', 1);
  if (latest?.status === 'complete' && latest.feedback) {
    return { success: true, feedback: latest, evaluation: null };
  }
  const feedbackRecord = await persistFeedback(base44, latest ?? existing, workout_id, athlete_id, { ...data, ...recording });
  const failed = data.status === 'failed';
  let coachMsg = null;

  try {
    await base44.asServiceRole.entities.WorkoutSession.update(workout_id, { post_workout_feedback_id: feedbackRecord.id });
  } catch (linkErr) {
    console.warn('Failed to link feedback to session:', linkErr);
  }

  if (!failed) {
    coachMsg = await base44.asServiceRole.entities.CoachMessage.create({
      athlete_id,
      message_type: 'performance_summary',
      content_text: feedbackRecord.feedback,
      triggered_by_workout_session_id: workout_id,
    }).catch((error: any) => {
      console.warn('postWorkoutAIEvaluation coach message could not be saved:', error?.status ?? 'unknown');
      return null;
    });
    await sendAthletePush(base44, athlete_id, {
      title: 'New coach insight',
      content: 'Your post-workout AI evaluation is ready to review.',
      action_label: 'View insight',
      action_url: `/workouts/${workout_id}`,
    }).catch((e: any) => console.warn('postWorkoutAIEvaluation push failed:', e?.message));
  }

  return { success: !failed, feedback: feedbackRecord, evaluation: coachMsg };
}