// base44/shared/individualResponse.ts
// Individual training response intelligence. Pure and deterministic: no model call
// runs in this module, and every number is computed from recorded sessions.
//
// The scientific contract, in the order it matters:
//   1. A personal response is only fitted from sessions that carry a real
//      performance index (speed or power per heartbeat) AND a modelled fitness
//      value on that day. Nothing is interpolated across a missing day.
//   2. Fitness (CTL) and form (TSB) enter the fit separately, so a rise in
//      performance can be attributed to chronic load rather than to being fresh.
//   3. The fit is only allowed to speak with authority when it beats a simple
//      out-of-sample baseline (leave-one-out, compared against a time trend and
//      against the athlete's own mean). Otherwise it stays provisional and is
//      never used for a recommendation.
//   4. Uncertainty is reported, never a point prediction. Forecasts carry an 80%
//      prediction interval and name the scenario they assume.
//   5. A deviation from the pattern is a reading, not a diagnosis.

import { addDays, isCalendarDate, sessionMinutes } from './weeklySynthesis.ts';
import { assessComparability, summariseComparability, DOMAIN_LABELS } from './sessionComparability.ts';

export const RESPONSE_WINDOW_DAYS = 182;
export const MIN_RESPONSE_SESSIONS = 12;
export const MIN_RESPONSE_SPAN_DAYS = 28;
export const MIN_CTL_RANGE = 8;
export const MIN_LOO_IMPROVEMENT_PCT = 10;
export const MIN_RESIDUALS_FOR_ANOMALY = 8;
export const SIMULATION_DAYS = 28;
export const DEFAULT_TAU_FITNESS = 42;
export const DEFAULT_TAU_FATIGUE = 7;
export const MAX_ROWS_PER_SPORT = 120;
export const FORECAST_INTERVAL_LEVEL = 0.8;
export const MAX_STATE_LAG_DAYS = 2;
export const MIN_READINESS_FOR_FIT = 25;

export const RESPONSE_STATUSES = ['authoritative', 'provisional', 'insufficient'] as const;
export type ResponseStatus = (typeof RESPONSE_STATUSES)[number];

export const ZONE_FACTORS: Record<number, number> = { 1: 0.6, 2: 0.9, 3: 1.3, 4: 1.7, 5: 2.1 };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (v: number, places = 1) => Math.round(v * 10 ** places) / 10 ** places;
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

export function sportLabel(sport: unknown): string {
  if (sport === 'running') return 'Running';
  if (sport === 'cycling') return 'Cycling';
  if (sport === 'swimming') return 'Swimming';
  return 'Endurance';
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

// ---------------------------------------------------------------------------
// Small linear algebra. Three parameters at most, so closed-form solving with
// partial pivoting is enough and keeps the module dependency free.
// ---------------------------------------------------------------------------

function invert(matrix: number[][]): number[][] | null {
  const n = matrix.length;
  const a = matrix.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-10) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const divisor = a[col][col];
    for (let c = 0; c < 2 * n; c += 1) a[col][c] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      if (!factor) continue;
      for (let c = 0; c < 2 * n; c += 1) a[row][c] -= factor * a[col][c];
    }
  }
  return a.map((row) => row.slice(n));
}

// Two-sided critical values for the 80% and 90% intervals, dof 1..30, then the
// normal limit. Enough precision for an interval that is reported to one decimal.
const T80 = [3.078, 1.886, 1.638, 1.533, 1.476, 1.44, 1.415, 1.397, 1.383, 1.372, 1.363, 1.356, 1.35, 1.345, 1.341, 1.337, 1.333, 1.33, 1.328, 1.325, 1.323, 1.321, 1.319, 1.318, 1.316, 1.315, 1.314, 1.313, 1.311, 1.31];
const T90 = [6.314, 2.92, 2.353, 2.132, 2.015, 1.943, 1.895, 1.86, 1.833, 1.812, 1.796, 1.782, 1.771, 1.761, 1.753, 1.746, 1.74, 1.734, 1.729, 1.725, 1.721, 1.717, 1.714, 1.711, 1.708, 1.706, 1.703, 1.701, 1.699, 1.697];

export function tCritical(dof: number, level: 0.8 | 0.9): number {
  const table = level === 0.9 ? T90 : T80;
  if (!finite(dof) || dof < 1) return level === 0.9 ? 1.645 : 1.282;
  if (dof <= 30) return table[Math.round(dof) - 1];
  return level === 0.9 ? 1.645 : 1.282;
}

export interface FitRow {
  date: string;
  sport: string;
  y: number;
  ctl: number;
  tsb: number | null;
  tier: 'stream' | 'summary';
  readiness: number | null;
  domain?: string;
  load28?: number | null;
}

/** How fitness enters the model. Log is the nonlinear dose-response candidate. */
type FitFeature = 'ctl' | 'log_ctl';

const featureValue = (feature: FitFeature, ctl: number) =>
  feature === 'log_ctl' ? Math.log(Math.max(1, ctl)) : ctl;

const featureDelta = (feature: FitFeature, from: number, to: number) =>
  featureValue(feature, to) - featureValue(feature, from);

interface Fit {
  beta: number[];
  se: number[];
  inverse: number[][];
  sigma: number;
  dof: number;
  n: number;
  k: number;
  meanCtl: number;
  meanTsb: number;
  useTsb: boolean;
  sse: number;
  sst: number;
  feature: FitFeature;
}

function fitModel(rows: FitRow[], useTsb: boolean, feature: FitFeature = 'ctl'): Fit | null {
  const n = rows.length;
  const k = useTsb ? 3 : 2;
  if (n < k + 3) return null;
  const meanCtl = mean(rows.map((row) => featureValue(feature, row.ctl)));
  const meanTsb = useTsb ? mean(rows.map((row) => row.tsb ?? 0)) : 0;
  const design = (row: FitRow) =>
    [1, featureValue(feature, row.ctl) - meanCtl, useTsb ? (row.tsb ?? 0) - meanTsb : 0].slice(0, k);

  const xtx = Array.from({ length: k }, () => new Array(k).fill(0));
  const xty = new Array(k).fill(0);
  for (const row of rows) {
    const x = design(row);
    for (let i = 0; i < k; i += 1) {
      xty[i] += x[i] * row.y;
      for (let j = 0; j < k; j += 1) xtx[i][j] += x[i] * x[j];
    }
  }
  const inverse = invert(xtx);
  if (!inverse) return null;
  const beta = inverse.map((row) => row.reduce((sum, value, index) => sum + value * xty[index], 0));

  let sse = 0;
  for (const row of rows) {
    const x = design(row);
    const predicted = beta.reduce((sum, value, index) => sum + value * x[index], 0);
    sse += (row.y - predicted) ** 2;
  }
  const meanY = mean(rows.map((row) => row.y));
  const sst = rows.reduce((sum, row) => sum + (row.y - meanY) ** 2, 0);
  const dof = n - k;
  const variance = sse / dof;
  const sigma = variance > 0 ? Math.sqrt(variance) : 0;
  const se = inverse.map((row, index) => Math.sqrt(Math.max(0, variance * row[index])));
  return { beta, se, inverse, sigma, dof, n, k, meanCtl, meanTsb, useTsb, sse, sst, feature };
}

function predictLog(fit: Fit, ctl: number, tsb: number | null): number {
  const x = [1, featureValue(fit.feature, ctl) - fit.meanCtl, fit.useTsb ? (tsb ?? 0) - fit.meanTsb : 0].slice(0, fit.k);
  return fit.beta.reduce((sum, value, index) => sum + value * x[index], 0);
}

/** Variance of the fitted mean change between two states. The intercept cancels. */
function varianceOfDelta(fit: Fit, dFeature: number, dTsb: number): number {
  const d = [0, dFeature, fit.useTsb ? dTsb : 0].slice(0, fit.k);
  let variance = 0;
  for (let i = 0; i < fit.k; i += 1) {
    for (let j = 0; j < fit.k; j += 1) variance += d[i] * fit.inverse[i][j] * d[j];
  }
  return Math.max(0, variance * fit.sigma ** 2);
}

function fitLine(points: { x: number; y: number }[]): { a: number; b: number } | null {
  if (points.length < 3) return null;
  const mx = mean(points.map((point) => point.x));
  const my = mean(points.map((point) => point.y));
  let sxx = 0;
  let sxy = 0;
  for (const point of points) {
    sxx += (point.x - mx) ** 2;
    sxy += (point.x - mx) * (point.y - my);
  }
  if (sxx === 0) return { a: my, b: 0 };
  const b = sxy / sxx;
  return { a: my - b * mx, b };
}

const mae = (errors: number[]) => (errors.length ? mean(errors.map((value) => Math.abs(value))) : null);
const pctChange = (logDelta: number) => round((Math.exp(logDelta) - 1) * 100, 1);
const intervalPct = (logDelta: number, se: number, t: number) => [
  pctChange(logDelta - t * se),
  pctChange(logDelta + t * se),
];

// ---------------------------------------------------------------------------
// Performance index: speed or power per heartbeat.
// ---------------------------------------------------------------------------

function tierOf(session: any): 'stream' | 'summary' {
  const coverage = session?.load_coverage_pct;
  const powerCoverage = session?.power_coverage_pct;
  const hasHeartRateCoverage = session?.load_source === 'stream' && finite(coverage) && coverage >= 80 && coverage <= 100;
  const hasPowerCoverage = session?.sport !== 'cycling' || (finite(powerCoverage) && powerCoverage >= 80 && powerCoverage <= 100);
  return hasHeartRateCoverage && hasPowerCoverage ? 'stream' : 'summary';
}

export function performanceIndex(session: any): { sport: string; value: number; unit: string; tier: 'stream' | 'summary' } | null {
  const minutes = sessionMinutes(session);
  if (minutes === null || minutes < 15 || minutes > 300) return null;
  const hr = session?.avg_hr;
  if (!finite(hr) || hr < 90 || hr > 195) return null;

  if (session?.sport === 'running' || session?.sport === 'trail_running') {
    const km = session?.distance_km;
    if (!finite(km) || km <= 0) return null;
    const speed = (km * 1000) / (minutes * 60);
    if (speed < 1 || speed > 8) return null;
    // Efficiency Factor is already normalised for grade by the ingest pipeline, so
    // it is preferred over raw average speed when the recording carries one.
    const ef = session?.efficiency_factor;
    const value = finite(ef) && ef >= 0.008 && ef <= 0.06 ? ef : speed / hr;
    return { sport: 'running', value, unit: 'm/s per bpm', tier: tierOf(session) };
  }
  if (session?.sport === 'cycling') {
    const power = session?.avg_power;
    const powerCoverage = session?.power_coverage_pct;
    // A summary average is not proof that the power sensor covered the session.
    // Missing legacy coverage stays unknown; never infer it from average watts.
    if (!finite(powerCoverage) || powerCoverage < 80 || powerCoverage > 100) return null;
    if (!finite(power) || power < 50 || power > 900) return null;
    return { sport: 'cycling', value: power / hr, unit: 'W per bpm', tier: tierOf(session) };
  }
  if (session?.sport === 'swimming') {
    const km = session?.distance_km;
    if (!finite(km) || km <= 0) return null;
    const speed = (km * 1000) / (minutes * 60);
    if (speed < 0.3 || speed > 3) return null;
    return { sport: 'swimming', value: speed / hr, unit: 'm/s per bpm', tier: tierOf(session) };
  }
  return null;
}

/**
 * The modelled fitness and form on a session's own day. A day whose chain has not
 * been recalculated is skipped rather than read as zero; a carry-forward of at
 * most two days is used only when that day is missing, and the lag is recorded.
 */
function stateLookup(metrics: any[]) {
  const byDate = new Map<string, any>();
  for (const row of metrics) {
    if (typeof row?.date === 'string') byDate.set(row.date, row);
  }
  return (date: string) => {
    for (let lag = 0; lag <= MAX_STATE_LAG_DAYS; lag += 1) {
      const key = addDays(date, -lag);
      const row = byDate.get(key);
      if (row && finite(row.calculated_ctl) && row.calculated_ctl > 0) {
        return {
          ctl: row.calculated_ctl as number,
          tsb: finite(row.calculated_tsb) ? (row.calculated_tsb as number) : null,
          date: key,
          lag,
        };
      }
    }
    return null;
  };
}

function readinessLookup(metrics: any[]) {
  const byDate = new Map<string, number>();
  for (const row of metrics) {
    if (typeof row?.date === 'string' && finite(row?.readiness_score)) byDate.set(row.date, row.readiness_score as number);
  }
  return (date: string) => byDate.get(date) ?? null;
}

// ---------------------------------------------------------------------------
// Fit one sport, with its calibration gate and out-of-sample validation.
// ---------------------------------------------------------------------------

function looMae(
  rows: FitRow[],
  predictFor: (train: FitRow[]) => ((row: FitRow) => number) | null,
): { mae: number | null; folds: number } {
  const errors: number[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const train = rows.filter((_, position) => position !== index);
    const predict = predictFor(train);
    if (!predict) continue;
    errors.push(rows[index].y - predict(rows[index]));
  }
  return { mae: errors.length ? mae(errors) : null, folds: errors.length };
}

/**
 * Compares every candidate model against the simplest baselines on the same
 * leave-one-out split. The linear model is the default; a nonlinear dose-response
 * model is only adopted when it predicts better by the required margin. Distributed
 * load is evaluated and reported but never adopted, because a lagged load cannot be
 * projected forward and a forecast built on it would be invented.
 */
function compareCandidateModels(rows: FitRow[], useTsb: boolean) {
  if (rows.length < 8) return null;
  const positions = new Map(rows.map((row, index) => [row.date, index]));

  const meanCandidate = looMae(rows, (train) => {
    const value = mean(train.map((row) => row.y));
    return () => value;
  });

  const trendCandidate = looMae(rows, (train) => {
    const line = fitLine(train.map((row) => ({ x: positions.get(row.date) ?? 0, y: row.y })));
    const fallback = mean(train.map((row) => row.y));
    return (row) => (line ? line.a + line.b * (positions.get(row.date) ?? 0) : fallback);
  });

  const linearCandidate = looMae(rows, (train) => {
    const foldFit = fitModel(train, useTsb, 'ctl');
    return foldFit ? (row) => predictLog(foldFit, row.ctl, row.tsb) : null;
  });

  const logCandidate = looMae(rows, (train) => {
    const foldFit = fitModel(train, useTsb, 'log_ctl');
    return foldFit ? (row) => predictLog(foldFit, row.ctl, row.tsb) : null;
  });

  const withLoad = rows.every((row) => finite(row.load28) && (row.load28 as number) > 0);
  const distributedCandidate = withLoad
    ? looMae(rows, (train) => {
        const foldFit = fitModel(train.map((row) => ({ ...row, ctl: row.load28 as number })), false, 'ctl');
        return foldFit ? (row) => predictLog(foldFit, row.load28 as number, null) : null;
      })
    : { mae: null, folds: 0 };

  const baselines = [
    { name: 'mean', value: meanCandidate.mae },
    { name: 'time_trend', value: trendCandidate.mae },
  ].filter((entry) => entry.value !== null) as { name: string; value: number }[];
  const baseline = baselines.sort((a, b) => a.value - b.value)[0] ?? null;

  const linearMae = linearCandidate.mae;
  const logMae = logCandidate.mae;
  const nonlinearImprovement =
    linearMae !== null && logMae !== null && linearMae > 0
      ? round(((linearMae - logMae) / linearMae) * 100, 1)
      : null;
  const adoptLog = nonlinearImprovement !== null && nonlinearImprovement >= MIN_LOO_IMPROVEMENT_PCT;

  return {
    folds: linearCandidate.folds,
    linear_mae: linearMae,
    log_ctl_mae: logMae,
    distributed_mae: distributedCandidate.mae,
    baseline_mae: baseline?.value ?? null,
    baseline_name: baseline?.name ?? null,
    nonlinear_improvement_pct: nonlinearImprovement,
    adopt_log: adoptLog,
    candidates: [
      { name: 'mean', mae_log: meanCandidate.mae === null ? null : round(meanCandidate.mae, 4), adopted: false },
      { name: 'time_trend', mae_log: trendCandidate.mae === null ? null : round(trendCandidate.mae, 4), adopted: false },
      { name: useTsb ? 'ctl_tsb' : 'ctl', mae_log: linearMae === null ? null : round(linearMae, 4), adopted: !adoptLog },
      { name: 'log_ctl', mae_log: logMae === null ? null : round(logMae, 4), adopted: adoptLog },
      {
        name: 'distributed_load',
        mae_log: distributedCandidate.mae === null ? null : round(distributedCandidate.mae, 4),
        adopted: false,
      },
    ],
    note: adoptLog
      ? 'A nonlinear dose-response model predicted better out of sample than the linear one and was adopted.'
      : 'No more complex model beat the linear one by the required margin out of sample, so the simpler model is kept.',
    distributed_note: withLoad
      ? 'Distributed load was evaluated and is reported, but it is not adopted for forecasting because a lagged load cannot be projected forward.'
      : 'Distributed load was not evaluated because not every session carries a recorded load.',
  };
}

export function fitSport(sport: string, rowsIn: FitRow[]) {
  const rows = [...rowsIn].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-MAX_ROWS_PER_SPORT);
  const sessions = rows.length;
  const spanDays = sessions > 1 ? daysBetween(rows[0].date, rows[sessions - 1].date) : 0;
  const ctls = rows.map((row) => row.ctl);
  const ctlRange = sessions ? round(Math.max(...ctls) - Math.min(...ctls), 1) : 0;
  const streamSessions = rows.filter((row) => row.tier === 'stream').length;
  const tsbVariation = new Set(rows.filter((row) => finite(row.tsb)).map((row) => Math.round((row.tsb as number) / 2))).size;
  const useTsb = sessions >= MIN_RESPONSE_SESSIONS && rows.every((row) => finite(row.tsb)) && tsbVariation >= 4;

  // Parameters are never fitted below the minimum sample: a slope drawn from six
  // sessions is not a personal response, and presenting one would be false precision.
  const linearFit = sessions >= MIN_RESPONSE_SESSIONS ? fitModel(rows, useTsb, 'ctl') : null;
  const selection = compareCandidateModels(rows, useTsb);
  let fit: Fit | null = linearFit;
  if (selection?.adopt_log && sessions >= MIN_RESPONSE_SESSIONS) {
    const logFit = fitModel(rows, useTsb, 'log_ctl');
    if (logFit) fit = logFit;
  }
  const unit = sport === 'cycling' ? 'W per bpm' : 'm/s per bpm';

  const gateReasons: string[] = [];
  if (sessions < MIN_RESPONSE_SESSIONS) gateReasons.push('sessions_below_minimum');
  if (spanDays < MIN_RESPONSE_SPAN_DAYS) gateReasons.push('span_too_short');
  if (ctlRange < MIN_CTL_RANGE) gateReasons.push('ctl_range_too_narrow');
  if (sessions >= MIN_RESPONSE_SESSIONS && !linearFit) gateReasons.push('fit_unavailable');

  let validation: any = { method: 'leave_one_out', folds: 0, mae_log: null, baseline: null, baseline_mae_log: null, improvement_pct: null, beats_baseline: false };
  let modelSe: number | null = null;

  if (fit && selection && selection.folds >= 8) {
    // The chosen model is scored on the same split as every candidate, so the
    // comparison is like for like: the linear model is only replaced when the
    // nonlinear candidate beats it here, not on the full sample.
    const chosenMae = fit.feature === 'log_ctl' ? selection.log_ctl_mae : selection.linear_mae;
    const improvement =
      chosenMae !== null && selection.baseline_mae !== null && selection.baseline_mae > 0
        ? round(((selection.baseline_mae - chosenMae) / selection.baseline_mae) * 100, 1)
        : null;
    validation = {
      method: 'leave_one_out',
      folds: selection.folds,
      mae_log: chosenMae === null ? null : round(chosenMae, 4),
      baseline: selection.baseline_name,
      baseline_mae_log: selection.baseline_mae === null ? null : round(selection.baseline_mae, 4),
      improvement_pct: improvement,
      beats_baseline: improvement !== null && improvement >= MIN_LOO_IMPROVEMENT_PCT,
    };
    if (improvement === null || improvement < MIN_LOO_IMPROVEMENT_PCT) gateReasons.push('no_out_of_sample_improvement');
    modelSe = fit.se[1] ?? null;
  } else if (fit) {
    gateReasons.push('no_out_of_sample_improvement');
  }

  const t90 = fit ? tCritical(fit.dof, 0.9) : 1.645;
  if (fit && modelSe !== null) {
    const low = fit.beta[1] - t90 * modelSe;
    const high = fit.beta[1] + t90 * modelSe;
    if (low <= 0 && high >= 0) gateReasons.push('slope_interval_includes_zero');
  }

  const status: ResponseStatus =
    gateReasons.length === 0 ? 'authoritative' : fit ? 'provisional' : 'insufficient';
  const r2 = fit && fit.sst > 0 ? round(1 - fit.sse / fit.sst, 2) : null;
  const referenceRow = rows[rows.length - 1] ?? null;
  const reference = referenceRow
    ? {
        date: referenceRow.date,
        ctl: round(referenceRow.ctl, 1),
        tsb: finite(referenceRow.tsb) ? round(referenceRow.tsb as number, 1) : null,
        predicted_ef: fit ? round(Math.exp(predictLog(fit, referenceRow.ctl, referenceRow.tsb)), 4) : null,
      }
    : null;

  // The effect is always expressed at the athlete's current fitness, so a nonlinear
  // model reports the same "percent per 10 points" language a linear one does.
  const referenceCtl =
    referenceRow?.ctl ?? (fit ? (fit.feature === 'log_ctl' ? Math.exp(fit.meanCtl) : fit.meanCtl) : null);
  const step10 = fit && referenceCtl !== null ? featureDelta(fit.feature, referenceCtl, referenceCtl + 10) : null;
  const coefficients =
    fit && step10 !== null
      ? {
          feature: fit.feature,
          ctl_log_per_point: round(fit.beta[1], 6),
          ctl_se: round(modelSe ?? fit.se[1] ?? 0, 6),
          ctl_pct_per_10: pctChange(fit.beta[1] * step10),
          ctl_ci_pct_per_10: intervalPct(fit.beta[1] * step10, (modelSe ?? fit.se[1] ?? 0) * step10, t90),
          tsb_log_per_point: fit.useTsb ? round(fit.beta[2], 6) : null,
          tsb_pct_per_10: fit.useTsb ? pctChange(fit.beta[2] * 10) : null,
          tsb_ci_pct_per_10: fit.useTsb ? intervalPct(fit.beta[2] * 10, (fit.se[2] ?? 0) * 10, t90) : null,
        }
      : null;

  return {
    sport,
    label: sportLabel(sport),
    unit,
    status,
    confidence: status === 'authoritative'
      ? sessions >= 20 && (validation.improvement_pct ?? 0) >= 20 && streamSessions / Math.max(1, sessions) >= 0.4
        ? 'high'
        : 'moderate'
      : 'low',
    sessions,
    stream_sessions: streamSessions,
    stream_share_pct: sessions ? round((streamSessions / sessions) * 100, 0) : null,
    span_days: spanDays,
    ctl_range: ctlRange,
    fatigue_term: useTsb,
    fit: fit
      ? {
          r2,
          residual_sd_log: round(fit.sigma, 4),
          dof: fit.dof,
          params: fit.k,
        }
      : null,
    coefficients,
    validation,
    model_selection: selection,
    reference,
    feature: fit?.feature ?? null,
    gate: { passed: gateReasons.length === 0, reasons: gateReasons },
    _fit: fit,
    _rows: rows,
  };
}

// ---------------------------------------------------------------------------
// Forecast: a scenario, not a promise.
// ---------------------------------------------------------------------------

function forecastScenario(fit: Fit, from: { ctl: number; tsb: number | null }, to: { ctl: number; tsb: number | null }, horizonDays: number, label: string, basis: string) {
  const dFeature = featureDelta(fit.feature, from.ctl, to.ctl);
  const dTsb = fit.useTsb ? (to.tsb ?? 0) - (from.tsb ?? 0) : 0;
  const delta = fit.beta[1] * dFeature + (fit.useTsb ? fit.beta[2] * dTsb : 0);
  const se = Math.sqrt(fit.sigma ** 2 + varianceOfDelta(fit, dFeature, dTsb));
  const t = tCritical(fit.dof, FORECAST_INTERVAL_LEVEL);
  return {
    label,
    basis,
    horizon_days: horizonDays,
    assumed_ctl: round(to.ctl, 1),
    assumed_tsb: finite(to.tsb) ? round(to.tsb as number, 1) : null,
    change_pct: pctChange(delta),
    interval_pct: intervalPct(delta, se, t),
    interval_level: FORECAST_INTERVAL_LEVEL,
  };
}

export function buildForecast(primary: any, simulation: any) {
  const fit: Fit | null = primary?._fit ?? null;
  const reference = primary?.reference ?? null;
  if (!fit || !reference || !finite(reference.ctl)) {
    return {
      available: false,
      reason: primary ? 'no_personal_model' : 'no_sport_model',
      authority: primary?.status ?? 'insufficient',
      scenarios: [],
      reference: reference ?? null,
    };
  }

  const scenarios = [
    forecastScenario(
      fit,
      { ctl: reference.ctl, tsb: reference.tsb },
      { ctl: reference.ctl, tsb: 0 },
      Math.max(7, Math.round(Math.abs(reference.tsb ?? 0))),
      'If fitness holds and you are fully recovered',
      'reference.ctl held, form returns to zero',
    ),
    forecastScenario(
      fit,
      { ctl: reference.ctl, tsb: reference.tsb },
      { ctl: reference.ctl + 5, tsb: reference.tsb },
      28,
      'If fitness rises five points and form holds',
      'reference.ctl plus 5, form unchanged',
    ),
  ];

  if (simulation?.available) {
    scenarios.push(
      forecastScenario(
        fit,
        { ctl: reference.ctl, tsb: reference.tsb },
        { ctl: simulation.proposed.end_ctl, tsb: simulation.proposed.end_tsb },
        simulation.days,
        'If the planned block is completed as written',
        'simulation.proposed.end_ctl',
      ),
    );
  }

  return {
    available: true,
    reason: null,
    authority: primary.status,
    interval_level: FORECAST_INTERVAL_LEVEL,
    reference,
    scenarios: scenarios.filter((scenario) => scenario.horizon_days > 0),
  };
}

// ---------------------------------------------------------------------------
// Anomaly detection: standardised residuals against the athlete's own pattern.
// ---------------------------------------------------------------------------

export function detectAnomalies(primary: any) {
  const fit: Fit | null = primary?._fit ?? null;
  const rows: FitRow[] = primary?._rows ?? [];
  if (!fit || rows.length < MIN_RESIDUALS_FOR_ANOMALY) {
    return {
      available: false,
      reason: !fit ? 'no_personal_model' : 'too_few_residuals',
      sigma_log: null,
      recent_sessions: 0,
      items: [],
      note: null,
    };
  }
  if (fit.sigma <= 1e-6) {
    return { available: false, reason: 'no_residual_variation', sigma_log: 0, recent_sessions: 0, items: [], note: null };
  }

  const residuals = rows.map((row) => ({
    date: row.date,
    z: (row.y - predictLog(fit, row.ctl, row.tsb)) / fit.sigma,
  }));
  const recent = residuals.slice(-10);
  const items: any[] = [];

  for (const entry of recent) {
    if (Math.abs(entry.z) < 2) continue;
    items.push({
      kind: 'session',
      date: entry.date,
      z: round(entry.z, 1),
      change_pct: pctChange(entry.z * fit.sigma),
      direction: entry.z > 0 ? 'above' : 'below',
      text: `Speed or power per heartbeat on ${entry.date} was ${Math.abs(pctChange(entry.z * fit.sigma))}% ${entry.z > 0 ? 'above' : 'below'} what your own training pattern predicts.`,
    });
  }

  const lastThree = residuals.slice(-3);
  if (lastThree.length === 3) {
    const meanZ = mean(lastThree.map((entry) => entry.z));
    if (Math.abs(meanZ) >= 1.5) {
      items.push({
        kind: 'block',
        date: lastThree[lastThree.length - 1].date,
        z: round(meanZ, 1),
        change_pct: pctChange(meanZ * fit.sigma),
        direction: meanZ > 0 ? 'above' : 'below',
        text: `The last three sessions averaged ${Math.abs(round(meanZ, 1))} standard deviations ${meanZ > 0 ? 'above' : 'below'} your established pattern, which reads as a shift rather than one unusual session.`,
      });
    }
  }

  return {
    available: true,
    reason: null,
    sigma_log: round(fit.sigma, 4),
    recent_sessions: recent.length,
    items: items.slice(0, 4),
    note: 'A deviation is not a problem by itself. It is a reading to check against how the session felt and what else changed.',
  };
}

// ---------------------------------------------------------------------------
// Plan simulation: the plan as written, stepped through the athlete's own
// fitness-fatigue time constants. Load here is a relative planning unit.
// ---------------------------------------------------------------------------

export function zoneFactor(zone: unknown): number {
  if (typeof zone !== 'string' || !zone.trim()) return 1;
  const match = zone.match(/([1-5])/);
  if (match) return ZONE_FACTORS[Number(match[1])] ?? 1;
  const lower = zone.toLowerCase();
  if (lower.includes('recovery') || lower.includes('easy')) return 0.9;
  if (lower.includes('threshold') || lower.includes('tempo')) return 1.7;
  if (lower.includes('interval') || lower.includes('vo2')) return 2.1;
  return 1;
}

export function plannedLoadUnits(session: any): number | null {
  const minutes = session?.prescribed_duration_minutes;
  if (!finite(minutes) || minutes <= 0) return null;
  return round(minutes * zoneFactor(session?.prescribed_intensity_zone), 1);
}

function stepLoad(dayLoad: Map<string, number>, today: string, days: number, startCtl: number, startAtl: number, tauFitness: number, tauFatigue: number) {
  let ctl = startCtl;
  let atl = startAtl;
  let peakAtl = atl;
  let minTsb = ctl - atl;
  let total = 0;
  for (let index = 1; index <= days; index += 1) {
    const load = dayLoad.get(addDays(today, index)) ?? 0;
    total += load;
    ctl += (load - ctl) / tauFitness;
    atl += (load - atl) / tauFatigue;
    peakAtl = Math.max(peakAtl, atl);
    minTsb = Math.min(minTsb, ctl - atl);
  }
  return {
    total_load: round(total),
    weekly_load: round(total / (days / 7)),
    end_ctl: round(ctl),
    end_atl: round(atl),
    end_tsb: round(ctl - atl),
    peak_atl: round(peakAtl),
    min_tsb: round(minTsb),
  };
}

export function simulatePlan(input: {
  today: string;
  planSessions?: any[];
  proposal?: any;
  startCtl: number | null;
  startAtl: number | null;
  tauFitness?: number | null;
  tauFatigue?: number | null;
  days?: number;
}) {
  const days = input.days && input.days > 0 ? Math.round(input.days) : SIMULATION_DAYS;
  const today = input.today;
  const upcoming = (input.planSessions ?? []).filter(
    (row) => row?.status === 'pending' && isCalendarDate(row?.date) && row.date > today && row.date <= addDays(today, days),
  );

  const items = upcoming.map((row) => {
    const prescribed = plannedLoadUnits(row);
    return {
      date: row.date as string,
      sport: row.sport ?? 'other',
      prescribed,
      load: prescribed,
      changed: false,
    };
  });
  let unsimulated = 0;
  for (const item of items) if (item.prescribed === null) unsimulated += 1;

  const changes = Array.isArray(input.proposal?.proposals) ? input.proposal.proposals : [];
  let applied = 0;
  for (const change of changes) {
    const date = change?.original?.date ?? change?.date;
    const minutes = change?.proposed?.duration_minutes;
    if (!isCalendarDate(date) || !finite(minutes) || minutes <= 0) continue;
    const sport = change?.original?.sport ?? change?.sport ?? null;
    const target = items.find(
      (item) => item.date === date && !item.changed && (sport === null || item.sport === sport || item.sport === 'other'),
    );
    if (!target) continue;
    target.load = round(minutes * zoneFactor(change?.proposed?.intensity_zone));
    target.changed = true;
    applied += 1;
  }

  // The current map keeps every session's prescribed load, including the ones a
  // proposal would replace, so the two trajectories are like for like.
  const currentMap = new Map<string, number>();
  const proposedMap = new Map<string, number>();
  for (const item of items) {
    if (item.prescribed !== null) currentMap.set(item.date, (currentMap.get(item.date) ?? 0) + item.prescribed);
    const proposed = item.load ?? item.prescribed;
    if (proposed !== null) proposedMap.set(item.date, (proposedMap.get(item.date) ?? 0) + proposed);
  }

  const startCtl = finite(input.startCtl) && (input.startCtl as number) > 0 ? (input.startCtl as number) : 0;
  const startAtl = finite(input.startAtl) && (input.startAtl as number) >= 0 ? (input.startAtl as number) : startCtl;
  const tauFitness = finite(input.tauFitness) && (input.tauFitness as number) > 0 ? (input.tauFitness as number) : DEFAULT_TAU_FITNESS;
  const tauFatigue = finite(input.tauFatigue) && (input.tauFatigue as number) > 0 ? (input.tauFatigue as number) : DEFAULT_TAU_FATIGUE;

  const available = upcoming.length > 0 && startCtl > 0;
  if (!available) {
    return {
      available: false,
      reason: startCtl > 0 ? 'no_upcoming_sessions' : 'no_current_load_state',
      days,
      planned_sessions: upcoming.length,
      unsimulated_sessions: unsimulated,
      changes_applied: applied,
      start: { ctl: round(startCtl), atl: round(startAtl), tsb: round(startCtl - startAtl) },
      current: null,
      proposed: null,
      delta: null,
      assumptions: [],
      limitations: [],
    };
  }

  const current = stepLoad(currentMap, today, days, startCtl, startAtl, tauFitness, tauFatigue);
  const proposed = stepLoad(proposedMap, today, days, startCtl, startAtl, tauFitness, tauFatigue);

  return {
    available: true,
    reason: null,
    days,
    planned_sessions: upcoming.length,
    unsimulated_sessions: unsimulated,
    changes_applied: applied,
    start: { ctl: round(startCtl), atl: round(startAtl), tsb: round(startCtl - startAtl) },
    current,
    proposed,
    delta: {
      total_load: round(proposed.total_load - current.total_load),
      end_ctl: round(proposed.end_ctl - current.end_ctl),
      peak_atl: round(proposed.peak_atl - current.peak_atl),
      min_tsb: round(proposed.min_tsb - current.min_tsb),
    },
    assumptions: [
      'Every planned session is completed exactly as written, and no unplanned session is added.',
      'Planned load is a relative unit (prescribed minutes × intensity factor), not a measured TRIMP.',
      `Fitness decays on a ${tauFitness}-day constant and fatigue on a ${tauFatigue}-day constant.`,
    ],
    limitations: [
      'The simulation steps modelled load only; it does not predict readiness, sleep or HRV.',
      'A session without a prescribed duration cannot be simulated and is counted separately.',
    ],
  };
}

// ---------------------------------------------------------------------------
// The block: everything the response view is allowed to say.
// ---------------------------------------------------------------------------

function loadOf(session: any): number {
  const trimp = session?.session_trimp;
  if (finite(trimp) && trimp > 0) return trimp;
  const tss = session?.session_tss;
  return finite(tss) && tss > 0 ? tss : 0;
}

/**
 * Daily load averaged over the trailing 28 days, used as the distributed-load
 * candidate. It is computed from the same recorded sessions as everything else, so
 * the candidate is tested on real history rather than a modelled guess.
 */
function rollingLoadLookup(sessions: any[]) {
  const rows = sessions
    .filter((session) => typeof session?.date === 'string')
    .map((session) => ({ date: session.date as string, load: loadOf(session) }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const dates = rows.map((row) => row.date);
  const prefix: number[] = [0];
  for (let index = 0; index < rows.length; index += 1) prefix.push(prefix[index] + rows[index].load);

  const firstAtOrAfter = (target: string) => {
    let low = 0;
    let high = dates.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (dates[mid] < target) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const firstAfter = (target: string) => {
    let low = 0;
    let high = dates.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (dates[mid] <= target) low = mid + 1;
      else high = mid;
    }
    return low;
  };

  return (date: string) => {
    const start = firstAtOrAfter(addDays(date, -27));
    const end = firstAfter(date);
    const total = prefix[end] - prefix[start];
    return total > 0 ? total / 28 : null;
  };
}

export function buildResponseBlock(input: {
  athleteId: string;
  asOf: string;
  sessions?: any[];
  metrics?: any[];
  planSessions?: any[];
  proposal?: any;
  tauFitness?: number | null;
  tauFatigue?: number | null;
  thresholdHr?: number | null;
}) {
  const { athleteId, asOf } = input;
  const windowStart = addDays(asOf, -RESPONSE_WINDOW_DAYS);
  const sessions = (input.sessions ?? []).filter((row) => isCalendarDate(row?.date));
  const metrics = Array.isArray(input.metrics) ? input.metrics : [];
  const stateAt = stateLookup(metrics);
  const readinessAt = readinessLookup(metrics);
  const rollingLoad = rollingLoadLookup(sessions);
  const thresholdHr = input.thresholdHr ?? null;

  const excluded = {
    before_window: 0,
    after_as_of: 0,
    no_performance_index: 0,
    no_modelled_state: 0,
    low_readiness: 0,
    implausible: 0,
    not_comparable: 0,
    intensity_unclassified: 0,
  };
  const readings: any[] = [];
  const rowsBySport = new Map<string, FitRow[]>();
  const rowsByDomain = new Map<string, FitRow[]>();

  for (const session of sessions) {
    if (session.date < windowStart) {
      excluded.before_window += 1;
      continue;
    }
    if (session.date > asOf) {
      excluded.after_as_of += 1;
      continue;
    }
    // Comparability runs before anything is extracted: a session that cannot be
    // compared is left out by name, not silently averaged in with the rest.
    const reading = assessComparability(session, { thresholdHr });
    readings.push(reading);
    if (reading.domain === 'unknown') excluded.intensity_unclassified += 1;
    if (!reading.comparable) {
      excluded.not_comparable += 1;
      continue;
    }
    const index = performanceIndex(session);
    if (!index) {
      excluded.no_performance_index += 1;
      continue;
    }
    const state = stateAt(session.date);
    if (!state) {
      excluded.no_modelled_state += 1;
      continue;
    }
    const readiness = readinessAt(session.date);
    if (readiness !== null && readiness < MIN_READINESS_FOR_FIT) {
      excluded.low_readiness += 1;
      continue;
    }
    if (index.value <= 0) {
      excluded.implausible += 1;
      continue;
    }
    const row: FitRow = {
      date: session.date,
      sport: index.sport,
      y: Math.log(index.value),
      ctl: state.ctl,
      tsb: state.tsb,
      tier: index.tier,
      readiness,
      domain: reading.domain,
      load28: rollingLoad(session.date),
    };
    const sportRows = rowsBySport.get(index.sport) ?? [];
    sportRows.push(row);
    rowsBySport.set(index.sport, sportRows);
    const domainKey = `${index.sport}:${reading.domain}`;
    const domainRows = rowsByDomain.get(domainKey) ?? [];
    domainRows.push(row);
    rowsByDomain.set(domainKey, domainRows);
  }

  // Per sport, the model is fitted on one intensity domain only. When nothing could
  // be classified, every row is used and the limitation is stated plainly rather
  // than implying the mix was controlled for.
  const models = Array.from(rowsBySport.keys())
    .map((sport) => {
      const sportRows = rowsBySport.get(sport) ?? [];
      const byDomain = new Map<string, FitRow[]>();
      for (const row of sportRows) {
        const key = row.domain ?? 'unknown';
        const list = byDomain.get(key) ?? [];
        list.push(row);
        byDomain.set(key, list);
      }
      const ranked = Array.from(byDomain.entries()).sort((a, b) => b[1].length - a[1].length);
      const classified = ranked.filter(([domain]) => domain !== 'unknown');
      const basisDomain = classified.length ? classified[0][0] : 'unclassified';
      const basisRows = classified.length ? classified[0][1] : sportRows;
      const model = fitSport(sport, basisRows);
      return {
        ...model,
        basis_domain: basisDomain,
        domain_mix: ranked.map(([domain, rows]) => ({ domain, sessions: rows.length })),
      };
    })
    .sort((a, b) => {
      const rank = (model: any) => (model.status === 'authoritative' ? 3 : model.status === 'provisional' ? 2 : 1);
      return rank(b) - rank(a) || b.sessions - a.sessions;
    });

  const domains = Array.from(rowsByDomain.entries())
    .map(([key, rows]) => {
      const [sport, domain] = key.split(':');
      const model = fitSport(sport, rows);
      return {
        sport,
        domain,
        label: `${sportLabel(sport)} · ${DOMAIN_LABELS[domain] ?? domain}`,
        sessions: model.sessions,
        status: model.status,
        confidence: model.confidence,
        span_days: model.span_days,
        stream_share_pct: model.stream_share_pct,
        coefficients: model.coefficients,
        validation: model.validation,
        model_selection: model.model_selection,
        gate: model.gate,
      };
    })
    .filter((entry) => entry.sessions >= 4)
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 8);

  const comparability = summariseComparability(readings);

  const primary = models[0] ?? null;
  const status: ResponseStatus = models.some((model) => model.status === 'authoritative')
    ? 'authoritative'
    : models.some((model) => model.status === 'provisional')
      ? 'provisional'
      : 'insufficient';
  const confidence = models.some((model) => model.confidence === 'high')
    ? 'high'
    : models.some((model) => model.confidence === 'moderate')
      ? 'moderate'
      : 'low';

  const formRow = [...metrics]
    .filter((row) => typeof row?.date === 'string' && row.date <= asOf && finite(row?.calculated_ctl) && (row.calculated_ctl as number) > 0)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0] ?? null;

  const simulation = simulatePlan({
    today: asOf,
    planSessions: input.planSessions ?? [],
    proposal: input.proposal,
    startCtl: formRow ? (formRow.calculated_ctl as number) : null,
    startAtl: formRow && finite(formRow.calculated_atl) ? (formRow.calculated_atl as number) : null,
    tauFitness: input.tauFitness ?? null,
    tauFatigue: input.tauFatigue ?? null,
  });

  const forecast = buildForecast(primary, simulation);
  const anomalies = detectAnomalies(primary);

  const evidenceGaps: string[] = [];
  const cyclingSummaryOnly = sessions.filter((session: any) => session?.sport === 'cycling' &&
    finite(session?.avg_power) && session.avg_power >= 50 && session.avg_power <= 900 &&
    (!finite(session?.power_coverage_pct) || session.power_coverage_pct < 80 || session.power_coverage_pct > 100)).length;
  if (cyclingSummaryOnly > 0) {
    evidenceGaps.push(`${cyclingSummaryOnly} cycling sessions have average watts but no valid power-channel coverage of at least 80%; they are excluded from the personal cycling response fit.`);
  }
  for (const model of models) {
    if (model.sessions < MIN_RESPONSE_SESSIONS) {
      evidenceGaps.push(
        `${model.label} has ${model.sessions} usable session${model.sessions === 1 ? '' : 's'}; ${MIN_RESPONSE_SESSIONS} are needed before a personal response is fitted.`,
      );
    }
    if (model.sessions >= MIN_RESPONSE_SESSIONS && model.span_days < MIN_RESPONSE_SPAN_DAYS) {
      evidenceGaps.push(`${model.label} spans ${model.span_days} days; ${MIN_RESPONSE_SPAN_DAYS} are needed to separate fitness from fatigue.`);
    }
    if (model.sessions >= MIN_RESPONSE_SESSIONS && model.ctl_range < MIN_CTL_RANGE) {
      evidenceGaps.push(
        `${model.label} covers a fitness range of only ${model.ctl_range} points, which is too narrow to estimate how you respond to a load change.`,
      );
    }
    if (model.fit && !model.fatigue_term) {
      evidenceGaps.push(
        `${model.label} has no form (TSB) value on every session, so fatigue is not separated from fitness in that fit.`,
      );
    }
    if (model.stream_share_pct !== null && model.stream_share_pct < 50) {
      evidenceGaps.push(
        `${model.stream_share_pct}% of ${model.label.toLowerCase()} sessions carry a verified heart-rate stream; the rest use session averages.`,
      );
    }
    if (model.basis_domain === 'unclassified') {
      evidenceGaps.push(
        `${model.label} sessions carry neither a zone distribution nor a threshold heart rate, so intensity could not be separated for that model.`,
      );
    }
  }
  if (excluded.no_modelled_state > 0) {
    evidenceGaps.push(
      `${excluded.no_modelled_state} session${excluded.no_modelled_state === 1 ? '' : 's'} had no modelled fitness value on the day and were left out rather than interpolated.`,
    );
  }
  if (excluded.low_readiness > 0) {
    evidenceGaps.push(
      `${excluded.low_readiness} session${excluded.low_readiness === 1 ? '' : 's'} were recorded on a day with readiness below ${MIN_READINESS_FOR_FIT} and were left out of the fit.`,
    );
  }
  if (!simulation.available) {
    evidenceGaps.push(
      simulation.reason === 'no_upcoming_sessions'
        ? 'No planned session sits in the next four weeks, so the plan simulation has nothing to compare.'
        : 'No modelled fitness value is available today, so the plan simulation cannot start.',
    );
  }
  if (comparability.excluded > 0) {
    evidenceGaps.push(
      `${comparability.excluded} of ${comparability.assessed} recorded sessions were left out of the fit because they were not comparable; the audit names the reason for each.`,
    );
  }
  if (excluded.intensity_unclassified > 0) {
    evidenceGaps.push(
      `${excluded.intensity_unclassified} session${excluded.intensity_unclassified === 1 ? '' : 's'} had no zone distribution and no threshold heart rate, so their intensity could not be classified.`,
    );
  }
  if (status !== 'authoritative' && primary?.fit) {
    evidenceGaps.push(
      'The personal model is provisional: it does not yet beat a simple trend out of sample, so it is not used to authorise a plan change.',
    );
  }

  const limitations = [
    'Only comparable sessions from one intensity domain enter a sport model; threshold and interval work is modelled separately and never pooled with steady work.',
    'Terrain, wind, drafting and stops are not controlled for, and elevation gain is not stored on sessions, so grade is only handled when the ingest pipeline already normalised it.',
    'Heat and humidity exclude a session when they are recorded, but most sessions carry no environment value, so conditions remain an unmeasured source of noise.',
    'Load and form are modelled from recorded training; sessions that were not recorded are invisible to the fit.',
    'Illness is not a recorded field. A session is only left out when the readiness recorded for that day is very low, so an unwell session with no recovery data still enters the fit.',
    'Trail running is modelled separately from road running; pool and open-water swimming are still grouped.',
    'A relationship fitted to your history describes what has happened; it is not a guarantee of future response.',
  ];

  const headline =
    status === 'authoritative' && primary?.coefficients
      ? `${primary.label}: every 10 points of fitness is associated with ${primary.coefficients.ctl_pct_per_10 > 0 ? '+' : ''}${primary.coefficients.ctl_pct_per_10}% speed or power per heartbeat, and the model predicts better than a simple trend.`
      : status === 'provisional'
        ? `A personal ${primary?.label.toLowerCase() ?? 'endurance'} response is fitted, but it does not yet predict better than a simple trend, so it carries no authority in recommendations.`
        : 'There are not enough comparable recorded sessions to fit a personal response yet.';

  return {
    schema_version: 1,
    athlete_id: athleteId,
    as_of: asOf,
    window: {
      start: windowStart,
      end: asOf,
      days: RESPONSE_WINDOW_DAYS,
      sessions_recorded: sessions.filter((row) => row.date >= windowStart && row.date <= asOf).length,
      sessions_used: models.reduce((sum, model) => sum + model.sessions, 0),
      excluded,
    },
    status,
    confidence,
    primary_sport: primary?.sport ?? null,
    headline,
    models: models.map(({ _fit, _rows, ...rest }) => rest),
    domains,
    comparability,
    domain_labels: DOMAIN_LABELS,
    forecast,
    anomalies,
    simulation,
    current_form: formRow
      ? {
          date: formRow.date,
          ctl: round(formRow.calculated_ctl as number, 1),
          atl: finite(formRow.calculated_atl) ? round(formRow.calculated_atl as number, 1) : null,
          tsb: finite(formRow.calculated_tsb) ? round(formRow.calculated_tsb as number, 1) : null,
        }
      : null,
    evidence_gaps: evidenceGaps,
    limitations,
    provenance_legend: {
      measured: 'Running speed uses recorded session distance with verified heart-rate load coverage; cycling power additionally requires at least 80% directly recorded power-channel coverage. Summary watts alone are not treated as a verified power stream.',
      calculated: 'Computed by the documented model from recorded values, not a direct measurement.',
      inference: 'A judgement drawn from the model, reported with its interval and its authority.',
    },
  };
}

/** Compact facts for the coach briefing and any other consumer that must not see raw rows. */
export function responseForBriefing(block: any) {
  if (!block) return null;
  const primary = block.models?.[0] ?? null;
  return {
    status: block.status,
    confidence: block.confidence,
    sport: primary?.sport ?? null,
    headline: block.headline,
    sessions: primary?.sessions ?? 0,
    ctl_pct_per_10: primary?.coefficients?.ctl_pct_per_10 ?? null,
    ctl_ci_pct_per_10: primary?.coefficients?.ctl_ci_pct_per_10 ?? null,
    out_of_sample_improvement_pct: primary?.validation?.improvement_pct ?? null,
    gate_reasons: primary?.gate?.reasons ?? [],
    forecast: block.forecast?.available
      ? block.forecast.scenarios.map((scenario: any) => ({
          label: scenario.label,
          change_pct: scenario.change_pct,
          interval_pct: scenario.interval_pct,
        }))
      : [],
    anomalies: (block.anomalies?.items ?? []).slice(0, 3).map((item: any) => item.text),
    evidence_gaps: (block.evidence_gaps ?? []).slice(0, 4),
  };
}