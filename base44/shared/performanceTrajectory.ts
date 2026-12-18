// base44/shared/performanceTrajectory.ts
// Where the athlete's performance is heading, and how ready they are to race.
//
// Two rules keep this honest:
//   1. A trajectory is only stated when a personal model exists, and it is always
//      reported with the interval the model supports.
//   2. Race readiness is a composite of recorded training state, not a prediction
//      of a result. Every component is named so the score can be argued with.
//
// Pure: no SDK, no model, no I/O.

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (v: number, places = 0) => Math.round(v * 10 ** places) / 10 ** places;

export const READINESS_WEIGHTS = {
  fitness: 0.3,
  form: 0.2,
  recovery: 0.2,
  consistency: 0.15,
  specificity: 0.15,
} as const;

const clamp = (value: number, low = 0, high = 100) => Math.max(low, Math.min(high, value));

/** Form score: full marks inside the productive band, falling away either side. */
export function formScore(tsb: number | null): number | null {
  if (!finite(tsb)) return null;
  if (tsb >= -5 && tsb <= 15) return 100;
  const distance = tsb < -5 ? -5 - tsb : tsb - 15;
  return clamp(100 - distance * 3);
}

export interface TrajectoryInput {
  asOf: string;
  response?: any;
  adaptation?: any;
  currentForm?: any;
  readiness?: { recent: number | null; prior: number | null; days: number };
  consistency?: { sessions_per_week: number | null; complete_weeks: number | null };
  peakCtl?: number | null;
  specificityPct?: number | null;
  adherence?: { completion_pct: number | null };
}

/**
 * The readiness composite. Components without evidence are dropped and the
 * remaining weights are renormalised, so a missing recovery signal cannot silently
 * count as a zero.
 */
export function raceReadiness(input: TrajectoryInput) {
  const form = input.currentForm ?? {};
  const ctl = finite(form.ctl) ? form.ctl : null;
  const tsb = finite(form.tsb) ? form.tsb : null;
  const peak = finite(input.peakCtl) && (input.peakCtl as number) > 0 ? (input.peakCtl as number) : null;
  const readinessRecent = finite(input.readiness?.recent) ? (input.readiness!.recent as number) : null;
  const sessionsPerWeek = finite(input.consistency?.sessions_per_week)
    ? (input.consistency!.sessions_per_week as number)
    : null;
  const specificity = finite(input.specificityPct) ? clamp(input.specificityPct as number) : null;

  const components: { key: string; label: string; score: number; weight: number; detail: string }[] = [];

  if (ctl !== null && peak !== null) {
    const score = clamp((ctl / peak) * 100);
    components.push({
      key: 'fitness',
      label: 'Fitness',
      score: round(score),
      weight: READINESS_WEIGHTS.fitness,
      detail: `${round(ctl)} fitness against a recent peak of ${round(peak)}`,
    });
  }
  const formValue = formScore(tsb);
  if (formValue !== null) {
    components.push({
      key: 'form',
      label: 'Form',
      score: round(formValue),
      weight: READINESS_WEIGHTS.form,
      detail: `Form (TSB) at ${round(tsb as number)}`,
    });
  }
  if (readinessRecent !== null) {
    components.push({
      key: 'recovery',
      label: 'Recovery',
      score: round(clamp(readinessRecent)),
      weight: READINESS_WEIGHTS.recovery,
      detail: `Readiness averaged ${round(readinessRecent)} across ${input.readiness?.days ?? 0} recorded days`,
    });
  }
  if (sessionsPerWeek !== null) {
    components.push({
      key: 'consistency',
      label: 'Consistency',
      score: round(clamp((sessionsPerWeek / 4) * 100)),
      weight: READINESS_WEIGHTS.consistency,
      detail: `${round(sessionsPerWeek, 1)} sessions per week`,
    });
  }
  if (specificity !== null) {
    components.push({
      key: 'specificity',
      label: 'Specificity',
      score: round(specificity),
      weight: READINESS_WEIGHTS.specificity,
      detail: `${round(specificity)}% of recent sessions are in the primary sport`,
    });
  }

  if (!components.length) {
    return {
      available: false,
      reason: 'no_recorded_state',
      score: null,
      status: 'unknown',
      components: [],
      note: null,
    };
  }

  const totalWeight = components.reduce((sum, component) => sum + component.weight, 0);
  const score = round(
    components.reduce((sum, component) => sum + component.score * component.weight, 0) / totalWeight,
  );

  const atlCtlRaw = input.adaptation?.load?.atl_ctl_ratio ?? input.adaptation?.load_state?.atl_ctl_ratio;
  const atlCtl = finite(atlCtlRaw) ? (atlCtlRaw as number) : null;
  const overreached = (finite(tsb) && (tsb as number) <= -25) || (atlCtl !== null && atlCtl >= 1.35);
  const status = overreached ? 'overreached' : score >= 75 ? 'ready' : score >= 55 ? 'building' : 'underprepared';

  return {
    available: true,
    reason: null,
    score,
    status,
    components,
    note:
      'Race readiness is a composite of recorded training state, not a prediction of a race result. It describes whether the work behind you supports a performance, not what the clock will say.',
  };
}

/**
 * The trajectory: the direction the personal model supports, with the interval
 * that model carries. No model means no trajectory, stated plainly.
 */
export function buildPerformanceTrajectory(input: TrajectoryInput) {
  const response = input.response ?? null;
  const primary = response?.models?.[0] ?? null;
  const coefficients = primary?.coefficients ?? null;
  const interval = Array.isArray(coefficients?.ctl_ci_pct_per_10) ? coefficients.ctl_ci_pct_per_10 : null;
  const adaptationState = input.adaptation?.classification?.state ?? null;

  const direction =
    !coefficients || !interval
      ? 'unknown'
      : interval[0] > 0
        ? 'improving'
        : interval[1] < 0
          ? 'declining'
          : coefficients.ctl_pct_per_10 > 0
            ? 'likely_improving'
            : 'flat';

  const scenario =
    (response?.forecast?.scenarios ?? []).find((entry: any) => entry.horizon_days >= 28) ??
    (response?.forecast?.scenarios ?? [])[0] ??
    null;

  const trajectoryAvailable = Boolean(primary?.fit && interval);
  const readiness = raceReadiness(input);

  const evidenceGaps: string[] = [];
  if (!trajectoryAvailable) {
    evidenceGaps.push(
      'No personal model is fitted yet, so no performance trajectory is stated. The direction stays unknown until the model earns authority.',
    );
  } else if (response?.status !== 'authoritative') {
    evidenceGaps.push(
      'The model is provisional, so the trajectory is shown with its interval and is not used to set expectations.',
    );
  }
  if (readiness.status === 'overreached') {
    evidenceGaps.push('Form and acute load show accumulated fatigue, so readiness reflects that rather than fitness.');
  }
  if (!readiness.available) {
    evidenceGaps.push('No fitness, form or recovery value is recorded today, so race readiness cannot be scored.');
  }

  return {
    available: trajectoryAvailable,
    authority: response?.status ?? 'insufficient',
    direction,
    adaptation_state: adaptationState,
    expected_change_pct: scenario?.change_pct ?? null,
    interval_pct: scenario?.interval_pct ?? null,
    horizon_days: scenario?.horizon_days ?? null,
    basis: scenario?.basis ?? null,
    interval_level: response?.forecast?.interval_level ?? 0.8,
    readiness,
    evidence_gaps: evidenceGaps,
    limitations: [
      'A trajectory extrapolates the fitted relationship between training load and performance. It is not a race prediction.',
      'The interval widens with every uncontrolled factor: terrain, heat, wind, sleep and illness.',
      'Readiness describes the training state behind the athlete today, not the outcome on race day.',
    ],
  };
}