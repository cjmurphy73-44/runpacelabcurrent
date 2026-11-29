import { compareMatchedEffort } from './efficiencyComparisons.ts';

// Read-only running observation. This does not estimate VO2max, derive VDOT from
// routine workouts, diagnose an injury or authorize progression.
const DAY = 86400000;
const dateMs = (value: unknown): number | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const t = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0,10) === value ? t : null;
};
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const rounded = (x: number) => Number(x.toFixed(1));
const RUN = new Set(['running', 'trail_running', 'treadmill_running']);
const MAX_MINUTES = 720;
const getMinutes = (r: any) => {
  const min = finite(r.duration_seconds) ? r.duration_seconds / 60 : r.duration_minutes;
  return finite(min) && min > 0 && min <= MAX_MINUTES ? min : null;
};
export function runningFitnessEvidence(workouts: unknown, referenceDay: string) {
  const today = dateMs(referenceDay);
  if (!Array.isArray(workouts) || today === null) return { state: 'unavailable', reason: 'invalid_history' };
  const seen = new Set<string>();
  const windows = [{ count:0, minutes:0, distinct:new Set<string>(), distance:0 }, { count:0, minutes:0, distinct:new Set<string>(), distance:0 }];
  let invalid = 0, total = 0, runDays = new Set<string>();
  for (const row of workouts) {
    if (!row || !RUN.has(row.sport) || typeof row.id !== 'string' || !row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    const when = dateMs(row.date);
    if (when === null || when > today || when <= today - 28 * DAY) continue;
    total++;
    const minutes = getMinutes(row);
    if (minutes === null) { invalid++; continue; }
    const age = (today - when) / DAY;
    const group = age < 14 ? 0 : 1;
    windows[group].count++;
    windows[group].minutes += minutes;
    windows[group].distinct.add(row.date);
    runDays.add(row.date);
    if (finite(row.distance_km) && row.distance_km > 0 && row.distance_km < 300) {
      windows[group].distance += row.distance_km;
    }
  }
  const clean = windows.map(({ count, minutes, distinct, distance }) => ({
    sessions:count, recorded_minutes:rounded(minutes), recorded_km:rounded(distance),
    distinct_days:distinct.size,
  }));
  const matched = compareMatchedEffort(workouts, referenceDay, 'running');
  const validComparison = clean[0].distinct_days >= 3 && clean[1].distinct_days >= 3 && invalid === 0;
  return {
    state: 'observational_only' as const,
    as_of: referenceDay,
    period_days: 28,
    recent_14d: clean[0],
    previous_14d: clean[1],
    recent_recorded_minutes_change_percent: validComparison && clean[1].recorded_minutes > 0
      ? rounded((clean[0].recorded_minutes / clean[1].recorded_minutes - 1) * 100) : null,
    change_state: validComparison ? 'recorded_workload_change' : 'insufficient_repeat_observations',
    matched_effort: matched,
    excluded_invalid_sessions: invalid,
    observed_running_days: runDays.size,
    fitness_inference: 'not_established',
    injury_clearance: 'not_established',
    limitations: [
      'Recorded running workload is not equivalent to aerobic capacity or fitness.',
      'Missing workouts are not confirmed rest; injury, deliberate cross-training and data gaps cannot be distinguished from workout data alone.',
      'Matched pace-versus-heart-rate comparison needs verified dense HR recording and repeatable efforts; it remains observational.',
      'Terrain, grade, heat, wind, running surface, device, pauses and symptoms can influence pace and heart rate.',
      'Do not infer readiness to run, injury recovery, race time or a new training prescription.',
    ],
  };
}
