export function calculateVDOTScore(timeSeconds: number, distanceMeters: number): number {
  const t = timeSeconds / 60;
  const velocity = distanceMeters / t;
  const percentMax = 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);
  const vo2 = -4.60 + 0.182258 * velocity + 0.000104 * Math.pow(velocity, 2);
  const vdot = vo2 / percentMax;
  return Math.round(vdot * 10) / 10;
}

export function calculateThresholdPace(vdot: number): { thresholdSecondsPerKm: number } {
  const speedMetersPerMin = 29.54 + 5.000663 * vdot - 0.007546 * Math.pow(vdot, 2);
  const secondsPerKm = (1000 / speedMetersPerMin) * 60;
  return { thresholdSecondsPerKm: Math.round(secondsPerKm) };
}

export function calculateMinettiGradePace(basePaceSecondsPerKm: number, gradePercent: number): number {
  const g = gradePercent / 100;
  const costMultiplier = 155.4 * Math.pow(g, 5) - 30.4 * Math.pow(g, 4) - 43.3 * Math.pow(g, 3) + 46.3 * Math.pow(g, 2) + 19.5 * g + 1.0;
  return Math.round(basePaceSecondsPerKm * Math.max(0.5, 1 / costMultiplier));
}

// Banister HR-based TRIMP. Re-exported here so ingestWorkoutFile/streamReconcile
// can import all physiology helpers from one module.
export function calcTrimp(durationMin: number, avgHr: number, restHr: number, maxHr: number, sex?: string): number {
  if (!durationMin || !avgHr || !maxHr || maxHr <= restHr) return 0;
  const hrr = Math.max(0, Math.min(1, (avgHr - restHr) / (maxHr - restHr)));
  const isFemale = sex === 'female';
  const a = isFemale ? 0.86 : 0.64;
  const b = isFemale ? 1.67 : 1.92;
  return Math.round(durationMin * hrr * a * Math.exp(b * hrr) * 100) / 100;
}

const WARMUP_SECONDS = 300;
const MIN_DECOUPLING_DURATION_MIN = 45;

function averageValues(values: (number | null | undefined)[]): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && !isNaN(v));
  if (valid.length === 0) return null;
  return valid.reduce((s, v) => s + v, 0) / valid.length;
}

function gradeCostFactor(grade: number): number {
  const s = Math.max(-0.45, Math.min(0.45, grade));
  const cf = 1 + 19 * s + 50.4 * s * s - 128.2 * s * s * s;
  return Math.max(0.5, Math.min(3, cf));
}

export interface StreamPoint {
  time: number;
  ngp: number;
  hr: number | null;
}

export function computeNgpSeries(stream: Array<{
  time: number; distance?: number | null; speed?: number | null;
  altitude?: number | null; heart_rate?: number | null;
}>): StreamPoint[] {
  const series: StreamPoint[] = [];
  for (let i = 1; i < stream.length; i++) {
    const prev = stream[i - 1];
    const cur = stream[i];
    const dTime = cur.time - prev.time;
    const dDist = (cur.distance ?? null) !== null && (prev.distance ?? null) !== null ? (cur.distance as number) - (prev.distance as number) : null;
    if (!dTime || dTime <= 0 || dDist === null || dDist <= 0) continue;
    const speed = cur.speed ?? (dDist / dTime);
    const dAlt = (cur.altitude ?? null) !== null && (prev.altitude ?? null) !== null ? (cur.altitude as number) - (prev.altitude as number) : 0;
    const grade = dDist > 0 ? dAlt / dDist : 0;
    const ngp = speed * gradeCostFactor(grade);
    series.push({ time: cur.time, ngp, hr: cur.heart_rate ?? null });
  }
  return series;
}

/**
 * Efficiency = integrated workload / integrated heart rate over the same
 * observed seconds. Drift = 100 × (1 − second-half efficiency / first-half
 * efficiency). Workload is grade-adjusted m/s for running or watts for
 * cycling. Compare equal elapsed halves after warmup. Coverage thresholds are
 * product evidence gates, not medical or physiological thresholds.
 */
export function computeDecouplingAndEF(
  ngpSeries: StreamPoint[],
  durationMinutes: number,
  _avgHrFallback?: number,
): { aerobic_decoupling: number | null; efficiency_factor: number | null; avg_ngp: number | null } {
  const avgNgp = averageValues(ngpSeries.map(point => Number.isFinite(point.ngp) ? point.ngp : null));
  const empty = { aerobic_decoupling: null, efficiency_factor: null, avg_ngp: avgNgp };
  const duration = durationMinutes * 60;
  if (!Number.isFinite(duration) || duration <= 0) return empty;
  const midpoint = (duration + WARMUP_SECONDS) / 2;
  const windows = [
    { start: 0, end: duration, seconds: 0, workload: 0, heartRate: 0 },
    { start: WARMUP_SECONDS, end: midpoint, seconds: 0, workload: 0, heartRate: 0 },
    { start: midpoint, end: duration, seconds: 0, workload: 0, heartRate: 0 },
  ];
  if (ngpSeries.some((point, index) => !Number.isFinite(point.time) || point.time < 0 ||
      (index > 0 && point.time <= ngpSeries[index - 1].time))) return empty;
  const valid = (point: StreamPoint) => Number.isFinite(point.ngp) && point.ngp >= 0 &&
    typeof point.hr === 'number' && Number.isFinite(point.hr) && point.hr >= 30 && point.hr <= 250;
  for (let index = 1; index < ngpSeries.length; index++) {
    const a = ngpSeries[index - 1], b = ngpSeries[index];
    const gap = b.time - a.time;
    if (gap > 5 || !valid(a) || !valid(b)) continue;
    for (const window of windows) {
      const low = Math.max(a.time, window.start);
      const high = Math.min(b.time, window.end);
      if (high <= low) continue;
      const fraction = ((low + high) / 2 - a.time) / gap;
      const seconds = high - low;
      window.seconds += seconds;
      window.workload += (a.ngp + (b.ngp - a.ngp) * fraction) * seconds;
      window.heartRate += (a.hr! + (b.hr! - a.hr!) * fraction) * seconds;
    }
  }
  const ratio = (window: typeof windows[number]) =>
    window.end > window.start && window.seconds >= 0.8 * (window.end - window.start) &&
    window.workload > 0 && window.heartRate > 0 ? window.workload / window.heartRate : null;
  const overall = ratio(windows[0]);
  const first = durationMinutes >= MIN_DECOUPLING_DURATION_MIN ? ratio(windows[1]) : null;
  const second = first !== null ? ratio(windows[2]) : null;
  return {
    avg_ngp: avgNgp,
    efficiency_factor: overall === null ? null : Number(overall.toFixed(4)),
    aerobic_decoupling: first === null || second === null ? null :
      Number(((1 - second / first) * 100).toFixed(2)),
  };
}

export function calcRTSS(durationSeconds: number, avgNgp: number, ftPaceMs: number): number {
  if (!durationSeconds || !avgNgp || !ftPaceMs) return 0;
  const intensityFactor = avgNgp / ftPaceMs;
  const rtss = (durationSeconds * avgNgp * intensityFactor) / (ftPaceMs * 3600) * 100;
  return Math.round(rtss * 100) / 100;
}