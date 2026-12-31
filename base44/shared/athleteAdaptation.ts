// base44/shared/athleteAdaptation.ts
// Multi-week adaptation intelligence. Pure and deterministic: every number is
// computed from recorded rows, and every statement carries the provenance of the
// evidence behind it. No model runs in this module.
//
// The contract is conservative in three specific ways, because these are the
// mistakes this layer exists to prevent:
//   1. A rising CTL is a modelled load trend, never proof of improved performance.
//      "progressing" requires a measured performance signal (speed or power per
//      heartbeat from stream-verified sessions).
//   2. A falling load is not proof of lost fitness. "detraining" requires measured
//      performance decline, or a sustained near-zero training block.
//   3. A week with no records is not proven rest, and the current week is partial,
//      so it never enters a trend calculation.

import { addDays, isCalendarDate, sessionLoad, sessionMinutes, weekStartOf } from './weeklySynthesis.ts';

export const ADAPTATION_WEEKS = 12;
export const MIN_COMPLETE_WEEKS = 4;
export const MIN_RECOVERY_DAYS = 4;
export const ADAPTATION_STATES = ['progressing', 'maintaining', 'detraining', 'uncertain'] as const;

export type AdaptationState = (typeof ADAPTATION_STATES)[number];
export type Provenance = 'measured' | 'calculated' | 'inference';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (v: number, places = 1) => Math.round(v * 10 ** places) / 10 ** places;
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
};
const deltaPct = (current: number | null, base: number | null) =>
  finite(current) && finite(base) && base > 0 ? round(((current - base) / base) * 100, 0) : null;
const signedPct = (value: number | null) =>
  value === null ? 'not compared' : `${value > 0 ? '+' : ''}${Math.round(value)}%`;

/** Least-squares slope, in y units per x unit. Null when there is no spread. */
export function linearSlope(points: { x: number; y: number }[]): number | null {
  if (!Array.isArray(points) || points.length < 2) return null;
  const n = points.length;
  const mx = points.reduce((a, p) => a + p.x, 0) / n;
  const my = points.reduce((a, p) => a + p.y, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (const point of points) {
    numerator += (point.x - mx) * (point.y - my);
    denominator += (point.x - mx) ** 2;
  }
  return denominator === 0 ? null : numerator / denominator;
}

/**
 * Speed or power per heartbeat from one session. Only stream-verified sessions
 * with near-complete heart-rate coverage qualify, so a summary estimate can never
 * be presented as a measured performance change.
 */
export function efficiencyOf(session: any): { sport: string; ef: number; unit: string } | null {
  const minutes = sessionMinutes(session);
  if (minutes === null || minutes < 20 || minutes > 240) return null;
  if (session?.load_source !== 'stream') return null;
  const coverage = session?.load_coverage_pct;
  if (!finite(coverage) || coverage < 80) return null;
  const hr = session?.avg_hr;
  if (!finite(hr) || hr < 90 || hr > 195) return null;

  if (session?.sport === 'cycling') {
    const power = session?.avg_power;
    if (!finite(power) || power < 50 || power > 900) return null;
    return { sport: 'cycling', ef: power / hr, unit: 'W per bpm' };
  }
  if (session?.sport === 'running' || session?.sport === 'trail_running') {
    const km = session?.distance_km;
    if (!finite(km) || km <= 0) return null;
    const speed = (km * 1000) / (minutes * 60);
    if (speed < 1 || speed > 8) return null;
    return { sport: 'running', ef: speed / hr, unit: 'm/s per bpm' };
  }
  return null;
}

function dailyLoads(rows: any[], weekStart: string) {
  const byDay = new Map<string, number>();
  for (const row of rows) {
    const load = sessionLoad(row);
    if (load === null) continue;
    byDay.set(row.date, (byDay.get(row.date) ?? 0) + load);
  }
  return Array.from({ length: 7 }, (_, i) => byDay.get(addDays(weekStart, i)) ?? 0);
}

/**
 * Foster monotony and strain. Monotony needs a full week of daily load including
 * days at zero, so it is only reported when at least five days are accounted for
 * by recorded training or an explicit rest declaration. A day with no record is
 * not rest, so it cannot stand in as a zero-load day.
 */
function monotonyOf(daily: number[], coveredDays: number) {
  if (coveredDays < 5) return { monotony: null, strain: null, reason: 'too_few_recorded_days' as const };
  const avg = mean(daily);
  if (avg <= 0) return { monotony: null, strain: null, reason: 'no_load' as const };
  const variance = mean(daily.map((value) => (value - avg) ** 2));
  const sd = Math.sqrt(variance);
  if (sd <= 0) return { monotony: null, strain: null, reason: 'no_spread' as const };
  const monotony = round(avg / sd, 2);
  return { monotony, strain: round(avg * 7 * monotony), reason: null };
}

export interface AdaptationInput {
  athleteId: string;
  asOf: string;
  tier?: string | null;
  sessions?: any[];
  metrics?: any[];
  planSessions?: any[];
  syntheses?: any[];
  hasActivePlan?: boolean;
}

/**
 * Builds every number the adaptation view is allowed to mention, then classifies
 * the athlete's direction from those numbers alone.
 */
export function buildAdaptationBlock(input: AdaptationInput) {
  const { athleteId, asOf } = input;
  const sessions = Array.isArray(input.sessions) ? input.sessions : [];
  const metrics = Array.isArray(input.metrics) ? input.metrics : [];
  const planRows = Array.isArray(input.planSessions)
    ? input.planSessions.filter((row) => isCalendarDate(row?.date))
    : [];
  const syntheses = Array.isArray(input.syntheses) ? input.syntheses : [];
  const validSessions = sessions.filter((row) => isCalendarDate(row?.date) && row.date <= asOf);
  // Recovery observations are historical evidence too. Reject malformed and
  // future-dated rows before weekly buckets or current-state summaries can see them.
  const validMetrics = metrics.filter((row) => isCalendarDate(row?.date) && row.date <= asOf);

  const currentWeekStart = weekStartOf(asOf);
  const weekStarts: string[] = [];
  for (let index = ADAPTATION_WEEKS - 1; index >= 0; index -= 1) {
    weekStarts.push(addDays(currentWeekStart, -7 * index));
  }
  const completeWeeks = weekStarts.filter((start) => addDays(start, 6) < asOf);
  const windowStart = weekStarts[0];

  // One bucket per week, oldest first. The current week is kept for display but
  // excluded from every trend and classification input.
  const buckets = weekStarts.map((start) => {
    const end = addDays(start, 6);
    const rows = validSessions.filter((row) => row.date >= start && row.date <= end);
    const weekMetrics = validMetrics.filter((m) => m.date >= start && m.date <= end);
    let load = 0;
    let loadCount = 0;
    let verifiedLoad = 0;
    let minutes = 0;
    let minutesCount = 0;
    for (const row of rows) {
      const value = sessionLoad(row);
      if (value !== null) {
        load += value;
        loadCount += 1;
        if (row.load_source === 'stream') verifiedLoad += value;
      }
      const mins = sessionMinutes(row);
      if (mins !== null) {
        minutes += mins;
        minutesCount += 1;
      }
    }
    // Collapse duplicate provider/import rows before deriving weekly recovery
    // summaries. Coverage, averages and medians must all use the same day-level
    // evidence so a chatty provider cannot overweight one calendar date.
    const metricsByDate = new Map<string, any[]>();
    for (const metric of weekMetrics) {
      const dayRows = metricsByDate.get(metric.date) ?? [];
      dayRows.push(metric);
      metricsByDate.set(metric.date, dayRows);
    }
    const dailyMetrics = [...metricsByDate.values()].map((dayRows) => {
      const dayMedian = (key: string) => {
        const values = dayRows.map((row) => row?.[key]).filter(finite);
        return values.length ? median(values) : null;
      };
      return {
        readiness: dayMedian('readiness_score'),
        hrv: dayMedian('hrv'),
        resting_hr: dayMedian('resting_hr'),
        sleep: dayMedian('sleep_duration_hours'),
        confirmed_rest: dayRows.some((row) => row?.confirmed_rest === true),
      };
    });
    const dailyValues = (key: 'readiness' | 'hrv' | 'resting_hr' | 'sleep') =>
      dailyMetrics.map((day) => day[key]).filter(finite);
    const readiness = dailyValues('readiness');
    const hrv = dailyValues('hrv');
    const restingHr = dailyValues('resting_hr');
    const recoveryDays = dailyMetrics.filter((day) =>
      finite(day.readiness) || finite(day.hrv) || finite(day.resting_hr) || finite(day.sleep),
    ).length;
    const restDays = dailyMetrics.filter((day) => day.confirmed_rest).length;
    const weekPlan = planRows.filter((row) => typeof row?.date === 'string' && row.date >= start && row.date <= end);
    return {
      week_start: start,
      week_end: end,
      partial: end >= asOf,
      sessions: rows.length,
      minutes: minutesCount > 0 ? round(minutes) : null,
      load: loadCount > 0 ? round(load) : null,
      verified_load: verifiedLoad > 0 ? round(verifiedLoad) : null,
      verified_share_pct: load > 0 ? round((verifiedLoad / load) * 100, 0) : null,
      training_days: new Set(rows.map((row) => row.date)).size,
      readiness_avg: readiness.length ? round(mean(readiness), 0) : null,
      hrv_avg: hrv.length ? round(median(hrv), 0) : null,
      resting_hr_avg: restingHr.length ? round(median(restingHr), 0) : null,
      recovery_days: recoveryDays,
      rest_days: restDays,
      planned: weekPlan.filter((row) => row?.status !== 'pending').length,
      completed: weekPlan.filter((row) => row?.status === 'completed').length,
      partial_completed: weekPlan.filter((row) => row?.status === 'partial').length,
      skipped: weekPlan.filter((row) => row?.status === 'skipped').length,
      modified: weekPlan.filter((row) => row?.status === 'modified').length,
      excess: weekPlan.filter((row) => row?.status === 'excess').length,
      daily_load: dailyLoads(rows, start),
    };
  });

  const complete = buckets.filter((bucket) => !bucket.partial);
  const currentBucket = buckets[buckets.length - 1];
  const recent = complete.slice(-4);
  const prior = complete.slice(-8, -4);
  const weeksWithTraining = complete.filter((bucket) => bucket.sessions > 0);
  const sufficient = complete.length >= MIN_COMPLETE_WEEKS && weeksWithTraining.length >= MIN_COMPLETE_WEEKS;

  // ---- consistency -------------------------------------------------------
  const sessionsPerWeek = (list: typeof complete) =>
    list.length ? round(mean(list.map((bucket) => bucket.sessions)), 1) : null;
  const minutesPerWeek = (list: typeof complete) =>
    list.length ? round(mean(list.map((bucket) => bucket.minutes ?? 0))) : null;
  const recentSessions = sessionsPerWeek(recent);
  const priorSessions = sessionsPerWeek(prior);
  const sessionsDelta = deltaPct(recentSessions, priorSessions);
  const sessionSlope = linearSlope(complete.map((bucket, index) => ({ x: index, y: bucket.sessions })));
  const consistencyTrend =
    sessionsDelta === null || sessionSlope === null
      ? 'unknown'
      : sessionsDelta >= 10 || sessionSlope >= 0.4
        ? 'improving'
        : sessionsDelta <= -10 || sessionSlope <= -0.4
          ? 'declining'
          : 'steady';

  const sortedDates = [...new Set(validSessions.map((row) => row.date))].sort();
  let longestGap = 0;
  for (let index = 1; index < sortedDates.length; index += 1) {
    const gap = Math.round(
      (Date.parse(`${sortedDates[index]}T00:00:00Z`) - Date.parse(`${sortedDates[index - 1]}T00:00:00Z`)) / 86_400_000,
    );
    if (gap > longestGap) longestGap = gap;
  }
  if (sortedDates.length) {
    const sinceLast = Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${sortedDates[sortedDates.length - 1]}T00:00:00Z`)) / 86_400_000);
    if (sinceLast > longestGap) longestGap = sinceLast;
  }

  const consistency = {
    complete_weeks: complete.length,
    complete_weeks_with_training: weeksWithTraining.length,
    sufficient,
    recent_sessions_per_week: recentSessions,
    prior_sessions_per_week: priorSessions,
    sessions_delta_pct: sessionsDelta,
    recent_minutes_per_week: minutesPerWeek(recent),
    prior_minutes_per_week: minutesPerWeek(prior),
    slope_sessions_per_week: sessionSlope === null ? null : round(sessionSlope, 2),
    trend: consistencyTrend,
    longest_gap_days: longestGap,
    current_week_sessions: currentBucket?.sessions ?? 0,
    current_week_partial: true,
  };

  // ---- adherence ---------------------------------------------------------
  const adherenceRows = complete.flatMap((bucket) => [bucket]);
  const recentPlanned = recent.reduce((sum, bucket) => sum + bucket.planned, 0);
  const priorPlanned = prior.reduce((sum, bucket) => sum + bucket.planned, 0);
  const completionOf = (list: typeof complete) => {
    const planned = list.reduce((sum, bucket) => sum + bucket.planned, 0);
    if (!planned) return null;
    const done = list.reduce((sum, bucket) => sum + bucket.completed + bucket.partial_completed * 0.5, 0);
    return round((done / planned) * 100, 0);
  };
  const recentCompletion = completionOf(recent);
  const priorCompletion = completionOf(prior);
  const completionDelta = deltaPct(recentCompletion, priorCompletion);
  const adherence = {
    available: recentPlanned + priorPlanned >= 4,
    planned: adherenceRows.reduce((sum, bucket) => sum + bucket.planned, 0),
    completed: adherenceRows.reduce((sum, bucket) => sum + bucket.completed, 0),
    partial: adherenceRows.reduce((sum, bucket) => sum + bucket.partial_completed, 0),
    skipped: adherenceRows.reduce((sum, bucket) => sum + bucket.skipped, 0),
    modified: adherenceRows.reduce((sum, bucket) => sum + bucket.modified, 0),
    excess: adherenceRows.reduce((sum, bucket) => sum + bucket.excess, 0),
    completion_pct: recentCompletion,
    prior_completion_pct: priorCompletion,
    completion_delta_pct: completionDelta,
    trend:
      completionDelta === null ? 'unknown' : completionDelta >= 8 ? 'improving' : completionDelta <= -8 ? 'declining' : 'steady',
    unplanned_sessions: validSessions.filter((row) => !row?.training_plan_session_id).length,
    has_active_plan: input.hasActivePlan === true,
  };

  // ---- load --------------------------------------------------------------
  const avgLoad = (list: typeof complete) => {
    const withLoad = list.filter((bucket) => bucket.load !== null);
    return withLoad.length ? round(mean(withLoad.map((bucket) => bucket.load as number))) : null;
  };
  // The most recent two weeks are the sensitive comparison, but a rest or an
  // interruption empties them. Falling back to the four-week average keeps a real
  // reduction visible instead of reading as "not compared".
  const recent2Load = avgLoad(recent.slice(-2));
  const recent4Load = avgLoad(recent);
  const recentLoad = recent2Load ?? recent4Load;
  const loadComparison = recent2Load !== null ? 'recent_two_weeks' : recent4Load !== null ? 'recent_four_weeks' : 'none';
  const priorLoad = avgLoad(prior);
  const loadDelta = deltaPct(recentLoad, priorLoad);
  const latestMonotonyWeek =
    [...complete].reverse().find((bucket) => bucket.training_days + bucket.rest_days >= 5) ?? null;
  const monotony = latestMonotonyWeek
    ? monotonyOf(latestMonotonyWeek.daily_load, latestMonotonyWeek.training_days + latestMonotonyWeek.rest_days)
    : { monotony: null, strain: null, reason: 'too_few_recorded_days' as const };

  const formRows = validMetrics
    .filter((row) => finite(row?.calculated_ctl))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const formRow = formRows.find((row) => (row.calculated_ctl as number) > 0) ?? formRows[0] ?? null;
  const ctl = formRow && finite(formRow.calculated_ctl) ? round(formRow.calculated_ctl, 0) : null;
  const atl = formRow && finite(formRow.calculated_atl) ? round(formRow.calculated_atl, 0) : null;
  const tsb = formRow && finite(formRow.calculated_tsb) ? round(formRow.calculated_tsb, 0) : null;
  const atlCtlRatio = finite(ctl) && ctl > 0 && finite(atl) ? round(atl / ctl, 2) : null;

  const ctlThen = (() => {
    if (!formRow) return null;
    const target = addDays(formRow.date, -28);
    const row = metrics.find((candidate) => candidate?.date === target && finite(candidate?.calculated_ctl));
    return row && (row.calculated_ctl as number) > 0 ? round(row.calculated_ctl, 0) : null;
  })();
  const ctlDelta = deltaPct(ctl, ctlThen);

  const rampPerWeek = loadDelta === null ? null : round(loadDelta / 2, 1);
  const progressionRisk =
    rampPerWeek !== null && rampPerWeek >= 10 && (atlCtlRatio ?? 0) >= 1.3
      ? 'high'
      : rampPerWeek !== null && (rampPerWeek >= 10 || (monotony.monotony ?? 0) >= 2)
        ? 'elevated'
        : 'normal';

  const load = {
    recent_load: recentLoad,
    prior_load: priorLoad,
    comparison: loadComparison,
    delta_pct: loadDelta,
    ramp_pct_per_week: rampPerWeek,
    ctl,
    atl,
    tsb,
    atl_ctl_ratio: atlCtlRatio,
    ctl_delta_28d_pct: ctlDelta,
    monotony: monotony.monotony,
    strain: monotony.strain,
    monotony_reason: monotony.reason,
    progression_risk: progressionRisk,
    form_state: tsb === null ? 'unknown' : tsb <= -20 ? 'fatigued' : tsb >= 5 ? 'fresh' : 'neutral',
  };

  // ---- measured performance ---------------------------------------------
  const recentSportCounts = new Map<string, number>();
  const priorSportCounts = new Map<string, number>();
  for (const row of validSessions) {
    if (row.date < addDays(currentWeekStart, -28) && row.date >= addDays(currentWeekStart, -56)) {
      priorSportCounts.set(row.sport ?? 'other', (priorSportCounts.get(row.sport ?? 'other') ?? 0) + 1);
    } else if (row.date >= addDays(currentWeekStart, -28)) {
      recentSportCounts.set(row.sport ?? 'other', (recentSportCounts.get(row.sport ?? 'other') ?? 0) + 1);
    }
  }
  const shareOf = (map: Map<string, number>, sport: string) => {
    const total = [...map.values()].reduce((a, b) => a + b, 0);
    return total ? (map.get(sport) ?? 0) / total : 0;
  };
  const runShareRecent = shareOf(recentSportCounts, 'running') + shareOf(recentSportCounts, 'trail_running');
  const runSharePrior = shareOf(priorSportCounts, 'running') + shareOf(priorSportCounts, 'trail_running');
  const sportMixShift = Math.abs(runShareRecent - runSharePrior);

  const withEfficiency = validSessions
    .map((row) => ({ row, result: efficiencyOf(row) }))
    .filter((entry) => entry.result !== null) as { row: any; result: { sport: string; ef: number; unit: string } }[];
  const recentCutoff = addDays(currentWeekStart, -28);
  const priorCutoff = addDays(currentWeekStart, -56);
  const recentEff = withEfficiency.filter((entry) => entry.row.date >= recentCutoff);
  const priorEff = withEfficiency.filter((entry) => entry.row.date >= priorCutoff && entry.row.date < recentCutoff);

  const sports = ['running', 'cycling'];
  const bySport = sports.map((sport) => {
    const recentValues = recentEff.filter((entry) => entry.result.sport === sport).map((entry) => entry.result.ef);
    const priorValues = priorEff.filter((entry) => entry.result.sport === sport).map((entry) => entry.result.ef);
    const available = recentValues.length >= 3 && priorValues.length >= 3 && sportMixShift <= 0.25;
    return {
      sport,
      unit: sport === 'cycling' ? 'W per bpm' : 'm/s per bpm',
      sessions_recent: recentValues.length,
      sessions_prior: priorValues.length,
      ef_recent: recentValues.length ? round(median(recentValues), 3) : null,
      ef_prior: priorValues.length ? round(median(priorValues), 3) : null,
      ef_delta_pct:
        available && median(priorValues) > 0
          ? round(((median(recentValues) - median(priorValues)) / median(priorValues)) * 100, 1)
          : null,
      available,
    };
  });
  const usable = bySport.filter((entry) => entry.available && entry.ef_delta_pct !== null);
  const primary = usable.sort((a, b) => b.sessions_recent - a.sessions_recent)[0] ?? null;

  const performance = {
    available: Boolean(primary),
    reason: primary
      ? null
      : sportMixShift > 0.25
        ? 'sport_mix_shift'
        : withEfficiency.length === 0
          ? 'no_stream_sessions'
          : 'too_few_comparable_sessions',
    sport: primary?.sport ?? null,
    unit: primary?.unit ?? null,
    ef_recent: primary?.ef_recent ?? null,
    ef_prior: primary?.ef_prior ?? null,
    ef_delta_pct: primary?.ef_delta_pct ?? null,
    sessions_recent: primary?.sessions_recent ?? 0,
    sessions_prior: primary?.sessions_prior ?? 0,
    stream_sessions_in_window: withEfficiency.length,
    sport_mix_shift: round(sportMixShift, 2),
    by_sport: bySport,
  };

  // ---- recovery ----------------------------------------------------------
  const recoveryWindow = (fromDays: number, toDays: number) => {
    const rows = validMetrics.filter(
      (row) => row.date > addDays(asOf, -fromDays) && row.date <= addDays(asOf, -toDays),
    );

    // Collapse provider/import duplicates to one robust daily value per signal.
    // Otherwise a device that emits several rows on one date can overweight that
    // date in the window average/median even though coverage correctly counts days.
    const rowsByDate = new Map<string, any[]>();
    for (const row of rows) {
      const dayRows = rowsByDate.get(row.date) ?? [];
      dayRows.push(row);
      rowsByDate.set(row.date, dayRows);
    }
    const daily = [...rowsByDate.values()].map((dayRows) => {
      const values = (key: string) => dayRows.map((row) => row?.[key]).filter(finite);
      const dayMedian = (key: string) => {
        const samples = values(key);
        return samples.length ? median(samples) : null;
      };
      return {
        readiness: dayMedian('readiness_score'),
        hrv: dayMedian('hrv'),
        resting_hr: dayMedian('resting_hr'),
        sleep: dayMedian('sleep_duration_hours'),
      };
    });
    const values = (key: 'readiness' | 'hrv' | 'resting_hr' | 'sleep') =>
      daily.map((day) => day[key]).filter(finite);

    return {
      days: daily.filter((day) =>
        finite(day.readiness) || finite(day.hrv) || finite(day.resting_hr) || finite(day.sleep),
      ).length,
      readiness: values('readiness').length ? round(mean(values('readiness')), 0) : null,
      hrv: values('hrv').length ? round(median(values('hrv')), 0) : null,
      resting_hr: values('resting_hr').length ? round(median(values('resting_hr')), 0) : null,
      sleep: values('sleep').length ? round(mean(values('sleep'))) : null,
    };
  };
  const recoveryRecent = recoveryWindow(14, 0);
  const recoveryPrior = recoveryWindow(28, 14);
  const recoveryAvailable = recoveryRecent.days >= MIN_RECOVERY_DAYS;
  const readinessDelta =
    recoveryAvailable && finite(recoveryRecent.readiness) && finite(recoveryPrior.readiness)
      ? round(recoveryRecent.readiness - recoveryPrior.readiness, 0)
      : null;
  const hrvDelta = deltaPct(recoveryRecent.hrv, recoveryPrior.hrv);
  const restingHrDelta =
    finite(recoveryRecent.resting_hr) && finite(recoveryPrior.resting_hr)
      ? round(recoveryRecent.resting_hr - recoveryPrior.resting_hr, 0)
      : null;
  const loadRising = loadDelta !== null && loadDelta >= 8;
  const readinessLagging = loadRising && readinessDelta !== null && readinessDelta <= -3;
  const hrvLagging = loadRising && hrvDelta !== null && hrvDelta <= -10;
  const recoveryPace =
    !recoveryAvailable || readinessDelta === null
      ? 'unknown'
      : readinessLagging || hrvLagging
        ? 'lagging'
        : readinessDelta >= -2
          ? 'keeping_pace'
          : 'unknown';
  // Which signal actually drove a lagging verdict, so the copy can name it.
  const lagDriver = recoveryPace !== 'lagging' ? null : readinessLagging ? 'readiness' : 'hrv';
  const recovery = {
    available: recoveryAvailable,
    days_recent: recoveryRecent.days,
    days_prior: recoveryPrior.days,
    readiness_recent: recoveryRecent.readiness,
    readiness_prior: recoveryPrior.readiness,
    readiness_delta: readinessDelta,
    hrv_recent: recoveryRecent.hrv,
    hrv_prior: recoveryPrior.hrv,
    hrv_delta_pct: hrvDelta,
    resting_hr_recent: recoveryRecent.resting_hr,
    resting_hr_delta: restingHrDelta,
    sleep_recent: recoveryRecent.sleep,
    pace: recoveryPace,
    lag_driver: lagDriver,
  };

  // ---- weekly synthesis continuity ---------------------------------------
  const weeklyHistory = syntheses
    .filter((row) => typeof row?.week_start === 'string')
    .sort((a, b) => (a.week_start < b.week_start ? 1 : -1))
    .slice(0, 8)
    .map((row) => ({
      week_start: row.week_start,
      status: row.status === 'complete' ? 'complete' : row.status === 'insufficient' ? 'insufficient' : 'pending',
      headline: typeof row.headline === 'string' ? row.headline.slice(0, 200) : '',
    }));

  const evidenceCoverage = {
    training: {
      status: sufficient ? 'adequate' : weeksWithTraining.length > 0 ? 'limited' : 'missing',
      observed: weeksWithTraining.length,
      required: MIN_COMPLETE_WEEKS,
      window_weeks: complete.length,
    },
    performance: {
      status: performance.available ? 'adequate' : withEfficiency.length > 0 ? 'limited' : 'missing',
      // Count eligible stream sessions in each window even when a sport-mix
      // shift prevents a like-for-like performance comparison.
      observed_recent: recentEff.length,
      observed_prior: priorEff.length,
      required_per_block: 3,
      reason: performance.reason,
    },
    recovery: {
      status: recovery.available ? 'adequate' : recovery.days_recent > 0 ? 'limited' : 'missing',
      observed: recovery.days_recent,
      required: MIN_RECOVERY_DAYS,
      window_days: 14,
    },
    adherence: {
      status: adherence.available ? 'adequate' : adherence.has_active_plan ? 'limited' : 'not_linked',
      observed: recentPlanned + priorPlanned,
      required: 4,
      has_active_plan: adherence.has_active_plan,
    },
  };

  const classification = classifyAdaptation({ consistency, load, performance, recovery, adherence });

  // ---- evidence gaps -----------------------------------------------------
  const evidenceGaps: string[] = [];
  if (!sufficient) {
    evidenceGaps.push(
      `Only ${weeksWithTraining.length} of the last ${complete.length} completed weeks contain recorded training; a direction needs ${MIN_COMPLETE_WEEKS}.`,
    );
  }
  if (!performance.available) {
    evidenceGaps.push(
      performance.reason === 'sport_mix_shift'
        ? 'The mix of sports changed between the two comparison blocks, so speed or power per heartbeat is not compared.'
        : performance.reason === 'no_stream_sessions'
          ? 'No stream-recorded session with near-complete heart-rate coverage is available, so performance change is not measured.'
          : 'Fewer than three comparable stream-recorded sessions sit in each comparison block, so performance change is not measured.',
    );
  }
  if (!recovery.available) {
    evidenceGaps.push(`Recovery was recorded on ${recovery.days_recent} of the last 14 days, so recovery pacing cannot be assessed.`);
  }
  if (!adherence.available) {
    evidenceGaps.push(
      adherence.has_active_plan
        ? 'Your plan has fewer than four settled sessions in the last eight weeks, so completion is not assessed.'
        : 'No training plan is linked over this window, so completion against a prescription is not assessed.',
    );
  }
  if (currentBucket && currentBucket.sessions > 0) {
    evidenceGaps.push('The current week is still running and is excluded from every trend and classification.');
  }
  if (load.monotony_reason === 'too_few_recorded_days') {
    evidenceGaps.push(
      'Monotony is withheld unless a week holds at least five days of recorded training or confirmed rest; an unrecorded day is not rest.',
    );
  }

  const working: { text: string; basis: string; provenance: Provenance }[] = [];
  const notWorking: { text: string; basis: string; provenance: Provenance }[] = [];
  if (performance.available && performance.ef_delta_pct !== null && performance.ef_delta_pct >= 2) {
    working.push({
      text: `${performance.sport === 'cycling' ? 'Power' : 'Speed'} per heartbeat is ${signedPct(performance.ef_delta_pct)} across ${performance.sessions_recent} matched recorded sessions.`,
      basis: 'performance.ef_delta_pct',
      provenance: 'measured',
    });
  }
  if (adherence.available && (adherence.completion_pct ?? 0) >= 80) {
    working.push({
      text: `${adherence.completion_pct}% of settled planned sessions were completed over the recent block.`,
      basis: 'adherence.completion_pct',
      provenance: 'calculated',
    });
  }
  if (recovery.pace === 'keeping_pace') {
    working.push({
      text: `Readiness is holding at ${recovery.readiness_recent} against ${recovery.readiness_prior} in the prior two weeks.`,
      basis: 'recovery.pace',
      provenance: 'calculated',
    });
  }
  if (consistency.trend === 'improving') {
    working.push({
      text: `Recorded sessions rose to ${consistency.recent_sessions_per_week} per week from ${consistency.prior_sessions_per_week}.`,
      basis: 'consistency.trend',
      provenance: 'calculated',
    });
  }
  if (recovery.pace === 'lagging') {
    const points = Math.abs(recovery.readiness_delta ?? 0);
    notWorking.push({
      text:
        recovery.lag_driver === 'hrv'
          ? `HRV fell ${Math.abs(recovery.hrv_delta_pct ?? 0)}% over the last two weeks while weekly load rose ${signedPct(load.delta_pct)}.`
          : `Load rose ${signedPct(load.delta_pct)} while readiness fell ${points} ${points === 1 ? 'point' : 'points'}.`,
      basis: 'recovery.pace',
      provenance: 'calculated',
    });
  }
  if (load.progression_risk !== 'normal') {
    notWorking.push({
      text: `Load is climbing ${load.ramp_pct_per_week}% per week with an acute-to-chronic ratio of ${load.atl_ctl_ratio ?? 'not calculated'}.`,
      basis: 'load.progression_risk',
      provenance: 'calculated',
    });
  }
  if (adherence.available && (adherence.completion_pct ?? 100) < 70) {
    notWorking.push({
      text: `${adherence.skipped} settled planned sessions were skipped and ${adherence.partial} were partial.`,
      basis: 'adherence.skipped',
      provenance: 'calculated',
    });
  }
  if (performance.available && performance.ef_delta_pct !== null && performance.ef_delta_pct <= -2) {
    notWorking.push({
      text: `${performance.sport === 'cycling' ? 'Power' : 'Speed'} per heartbeat is ${signedPct(performance.ef_delta_pct)} across ${performance.sessions_recent} matched recorded sessions.`,
      basis: 'performance.ef_delta_pct',
      provenance: 'measured',
    });
  }

  // Nothing is established when the window is too sparse to classify, so the
  // "what is working" section stays empty instead of implying a verdict.
  if (!sufficient) {
    working.length = 0;
    notWorking.length = 0;
  }

  const signals = [
    {
      key: 'consistency',
      label: 'Consistency',
      value: consistency.recent_sessions_per_week,
      unit: 'sessions/wk',
      trend: consistency.trend,
      provenance: 'calculated' as Provenance,
      text:
        consistency.recent_sessions_per_week === null
          ? 'Not enough completed weeks to compare.'
          : `${consistency.recent_sessions_per_week} recorded sessions per week over the last four completed weeks, against ${consistency.prior_sessions_per_week ?? 'no baseline'} before.`,
    },
    {
      key: 'load',
      label: 'Load response',
      value: load.delta_pct,
      unit: '% vs prior 4 weeks',
      trend: load.delta_pct === null ? 'unknown' : load.delta_pct >= 8 ? 'rising' : load.delta_pct <= -15 ? 'falling' : 'steady',
      provenance: 'calculated' as Provenance,
      text:
        load.delta_pct === null
          ? 'Weekly load could not be compared.'
          : `Recent weekly load is ${signedPct(load.delta_pct)} against the prior four weeks, with form (TSB) at ${load.tsb ?? 'not calculated'}.`,
    },
    {
      key: 'performance',
      label: 'Measured response',
      value: performance.available ? performance.ef_delta_pct : null,
      unit: performance.available ? `${performance.sport} ${performance.unit}` : '',
      trend:
        performance.available && performance.ef_delta_pct !== null
          ? performance.ef_delta_pct >= 2
            ? 'improving'
            : performance.ef_delta_pct <= -2
              ? 'declining'
              : 'steady'
          : 'not_measured',
      provenance: 'measured' as Provenance,
      text: performance.available
        ? `${performance.sport === 'cycling' ? 'Power' : 'Speed'} per heartbeat is ${signedPct(performance.ef_delta_pct)} between ${performance.sessions_prior} earlier and ${performance.sessions_recent} recent matched recorded sessions.`
        : 'No comparable stream-recorded sessions, so performance change is not measured.',
    },
    {
      key: 'recovery',
      label: 'Recovery pacing',
      value: recovery.readiness_delta,
      unit: 'readiness points',
      trend: recovery.pace === 'lagging' ? 'lagging' : recovery.pace === 'keeping_pace' ? 'keeping_pace' : 'unknown',
      provenance: 'calculated' as Provenance,
      text: !recovery.available
        ? `Recovery was recorded on ${recovery.days_recent} of the last 14 days.`
        : recovery.pace === 'lagging' && recovery.lag_driver === 'hrv'
          ? `HRV fell ${Math.abs(recovery.hrv_delta_pct ?? 0)}% over the last two weeks (${recovery.hrv_recent} ms against ${recovery.hrv_prior} ms) while load rose, though readiness held at ${recovery.readiness_recent}.`
          : `Readiness averaged ${recovery.readiness_recent} over the last two weeks against ${recovery.readiness_prior} before.`,
    },
  ];

  return {
    schema_version: 1,
    athlete_id: athleteId,
    as_of: asOf,
    window: {
      weeks: ADAPTATION_WEEKS,
      start: windowStart,
      end: addDays(currentWeekStart, 6),
      complete_weeks: complete.length,
      complete_weeks_with_training: weeksWithTraining.length,
      sufficient,
      partial_week_excluded: true,
    },
    constraints: { tier: input.tier || 'conservative' },
    consistency,
    adherence,
    load,
    performance,
    recovery,
    evidence_coverage: evidenceCoverage,
    classification,
    signals,
    working,
    notWorking,
    evidence_gaps: evidenceGaps,
    weekly_history: weeklyHistory,
    weeks_with_synthesis: weeklyHistory.filter((row) => row.status !== 'pending').length,
    weeks: buckets.map(({ daily_load, ...rest }) => rest),
    provenance_legend: {
      measured: 'Recorded by the device or athlete in a stream-verified session.',
      calculated: 'Computed from recorded data by a documented model, not a direct measurement.',
      inference: 'A judgement drawn from the calculated evidence, stated with its confidence.',
    },
  };
}

/**
 * The classification is the only inference in the block. It is a decision table,
 * not a score, so every outcome can be traced to the fields that produced it.
 */
export function classifyAdaptation(parts: any) {
  const { consistency, load, performance, recovery, adherence } = parts;
  const ef = performance?.available ? performance.ef_delta_pct : null;
  const measuredUp = performance?.available === true && finite(ef) && ef >= 2;
  const measuredDown = performance?.available === true && finite(ef) && ef <= -2;
  const loadRising = finite(load?.delta_pct) && load.delta_pct >= 8;
  const loadFalling = finite(load?.delta_pct) && load.delta_pct <= -15;
  const stableLoad = !loadRising && !loadFalling;
  const recoveryLagging = recovery?.pace === 'lagging';
  const adherenceOk = !adherence?.available || (finite(adherence?.completion_pct) && adherence.completion_pct >= 70);
  const interrupted = (consistency?.longest_gap_days ?? 0) >= 21;

  if (!consistency?.sufficient) {
    return {
      state: 'uncertain' as AdaptationState,
      confidence: 'low' as const,
      basis: ['consistency.complete_weeks_with_training'],
      explanation: `Only ${consistency?.complete_weeks_with_training ?? 0} of the last ${consistency?.complete_weeks ?? 0} completed weeks contain recorded training, so no direction is claimed.`,
      what_would_change_it: [
        `${MIN_COMPLETE_WEEKS} completed weeks with recorded training would allow a direction to be assessed.`,
      ],
    };
  }

  if (measuredDown && (loadFalling || interrupted)) {
    return {
      state: 'detraining' as AdaptationState,
      confidence: performance.sessions_recent >= 4 ? ('moderate' as const) : ('low' as const),
      basis: ['performance.ef_delta_pct', loadFalling ? 'load.delta_pct' : 'consistency.longest_gap_days'],
      explanation: `Speed or power per heartbeat fell ${Math.abs(ef as number)}% between matched recorded sessions while ${
        loadFalling ? `weekly load fell ${Math.abs(load.delta_pct)}%` : `training stopped for ${consistency.longest_gap_days} days`
      }.`,
      what_would_change_it: ['Two or three recorded sessions at a familiar effort would show whether the decline persists.'],
    };
  }

  // A sustained near-zero block is a detraining stimulus even without a measured
  // performance signal. The size of any loss is never estimated.
  if (!performance?.available && interrupted && loadFalling) {
    return {
      state: 'detraining' as AdaptationState,
      confidence: 'low' as const,
      basis: ['consistency.longest_gap_days', 'load.delta_pct'],
      explanation: `Training stopped for ${consistency.longest_gap_days} days and weekly load is ${Math.abs(load.delta_pct)}% below the prior month. No stream-recorded session shows the size of any fitness change.`,
      what_would_change_it: ['A recorded session at a familiar effort would show how much has changed.'],
    };
  }

  if (measuredUp && !measuredDown) {
    const basis = ['performance.ef_delta_pct'];
    if (loadRising) basis.push('load.delta_pct');
    if (!recoveryLagging) basis.push('recovery.pace');
    return {
      state: 'progressing' as AdaptationState,
      confidence:
        performance.sessions_recent >= 4 && !recoveryLagging ? ('high' as const) : ('moderate' as const),
      basis,
      explanation: `Speed or power per heartbeat rose ${ef}% between matched recorded sessions${loadRising ? ` while weekly load rose ${load.delta_pct}%` : ''}.`,
      what_would_change_it: [
        'A fall in speed per heartbeat at the same effort, or a widening fatigue gap, would change this reading.',
      ],
    };
  }

  // Rising load that is being tolerated is not proof that performance improved.
  if (loadRising && adherenceOk && !recoveryLagging && consistency.trend !== 'declining') {
    return {
      state: 'uncertain' as AdaptationState,
      confidence: 'low' as const,
      basis: ['load.delta_pct', 'adherence.completion_pct', 'performance.available'],
      explanation:
        'Load is rising and being completed, but no stream-recorded session shows whether performance is responding yet.',
      what_would_change_it: [
        'Three recorded sessions at a similar effort would show whether speed or power per heartbeat is rising.',
      ],
    };
  }

  // Load rising while recovery falls is its own uncertainty: the work is being
  // completed, but the athlete is not clearly recovering from it.
  if (loadRising && adherenceOk && recoveryLagging) {
    return {
      state: 'uncertain' as AdaptationState,
      confidence: 'low' as const,
      basis: ['load.delta_pct', 'recovery.pace'],
      explanation: `Weekly load rose ${load.delta_pct}% and the plan is being completed, but recovery is not keeping pace, so the response is not established.`,
      what_would_change_it: [
        'Two weeks of recovery holding while load stays at this level would show the work is being absorbed.',
      ],
    };
  }

  // A planned reduction is not detraining.
  if (loadFalling && !measuredDown) {
    return {
      state: 'uncertain' as AdaptationState,
      confidence: 'low' as const,
      basis: ['load.delta_pct', 'recovery.pace'],
      explanation: `Weekly load is ${Math.abs(load.delta_pct)}% below the prior month with no measured performance decline, so lost fitness is not claimed.`,
      what_would_change_it: ['A recorded session at a familiar effort would show whether the reduction cost anything.'],
    };
  }

  if (stableLoad && !measuredDown && !recoveryLagging && adherenceOk) {
    return {
      state: 'maintaining' as AdaptationState,
      confidence: performance?.available ? ('moderate' as const) : ('low' as const),
      basis: ['load.delta_pct', performance?.available ? 'performance.ef_delta_pct' : 'recovery.pace'],
      explanation: performance?.available
        ? 'Load and speed or power per heartbeat both held within a few percent across the recent block.'
        : 'Load held steady and recovery is keeping pace, with no measured performance change either way.',
      what_would_change_it: [
        'A sustained load change, or a measured change in speed per heartbeat, would move this out of maintenance.',
      ],
    };
  }

  return {
    state: 'uncertain' as AdaptationState,
    confidence: 'low' as const,
    basis: ['load.delta_pct', 'recovery.pace', 'adherence.completion_pct'],
    explanation: 'The recorded signals disagree or are too sparse to call a direction.',
    what_would_change_it: [
      'Four consistent weeks with at least three comparable recorded sessions would settle the direction.',
    ],
  };
}

/** Compact facts for the coach briefing. Text only: no identifiers, no raw rows. */
export function adaptationForBriefing(block: any) {
  if (!block || !block.classification) return null;
  return {
    state: block.classification.state,
    confidence: block.classification.confidence,
    explanation: block.classification.explanation,
    consistency_trend: block.consistency?.trend ?? 'unknown',
    sessions_per_week_recent: block.consistency?.recent_sessions_per_week ?? null,
    load_delta_pct: block.load?.delta_pct ?? null,
    ramp_pct_per_week: block.load?.ramp_pct_per_week ?? null,
    atl_ctl_ratio: block.load?.atl_ctl_ratio ?? null,
    performance_available: block.performance?.available === true,
    performance_delta_pct: block.performance?.ef_delta_pct ?? null,
    recovery_pace: block.recovery?.pace ?? 'unknown',
    adherence_pct: block.adherence?.completion_pct ?? null,
    evidence_coverage: block.evidence_coverage ?? null,
    working: (block.working ?? []).map((item: any) => item.text).slice(0, 3),
    not_working: (block.notWorking ?? []).map((item: any) => item.text).slice(0, 3),
    evidence_gaps: (block.evidence_gaps ?? []).slice(0, 4),
  };
}