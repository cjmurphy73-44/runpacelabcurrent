// base44/shared/weeklySynthesis.ts
// Deterministic weekly training block plus the evidence gate for the model-written
// weekly synthesis. Everything here is pure so the numbers, the week boundaries and
// the screening rules can be unit-tested without a backend. The handler owns all
// SDK reads and writes.
//
// The contract is deliberately conservative: a section of the synthesis is only
// allowed to exist when the data behind it exists. A model answer that cites a
// source the athlete does not have (a baseline with too few weeks, recovery that
// was never recorded, a plan that does not exist) is dropped rather than shown.

export const WEEK_DAYS = 7;
export const BASELINE_WEEKS = 4;
const CALENDAR = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CLIENT_SKEW_DAYS = 2;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (v: number, places = 1) => Math.round(v * 10 ** places) / 10 ** places;
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !CALENDAR.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const back = new Date(Date.UTC(y, m - 1, d));
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** 0 = Monday … 6 = Sunday. */
export function dayOfWeek(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function weekStartOf(date: string): string {
  return addDays(date, -dayOfWeek(date));
}

export function weekWindow(start: string) {
  const dates = Array.from({ length: WEEK_DAYS }, (_, i) => addDays(start, i));
  return { start, end: dates[WEEK_DAYS - 1], dates };
}

export function serverUtcDate(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * The athlete's own local date decides which week they are looking at. A client
 * date is accepted only when it is a real calendar date within two days of the
 * server date, so a clock set far in the past or future cannot move the window.
 */
export function resolveReportDate(today: unknown, nowMs = Date.now()) {
  const server = serverUtcDate(nowMs);
  if (!isCalendarDate(today)) return { date: server, basis: 'server_utc' as const };
  const diff = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${server}T00:00:00Z`)) / 86_400_000,
  );
  if (!Number.isFinite(diff) || Math.abs(diff) > MAX_CLIENT_SKEW_DAYS) {
    return { date: server, basis: 'server_utc' as const };
  }
  return { date: today, basis: 'athlete_local' as const };
}

export function synthesisWeekKey(athleteId: string, weekStart: string): string {
  return `${athleteId}:${weekStart}`;
}

/** One stored summary per athlete-week is reused unless the athlete asks for a rebuild. */
export function shouldReuseStored(stored: any, refresh: boolean): boolean {
  if (!stored || refresh) return false;
  return stored.status === 'complete' || stored.status === 'insufficient';
}

export function sessionMinutes(session: any): number | null {
  const seconds = session?.duration_seconds;
  if (finite(seconds) && seconds > 0) return seconds / 60;
  const minutes = session?.duration_minutes;
  return finite(minutes) && minutes > 0 ? minutes : null;
}

export function sessionLoad(session: any): number | null {
  const trimp = session?.session_trimp;
  if (finite(trimp) && trimp > 0) return trimp;
  const tss = session?.session_tss;
  return finite(tss) && tss > 0 ? tss : null;
}

function sportKey(session: any): string {
  return typeof session?.sport === 'string' && session.sport ? session.sport : 'other';
}

export interface WeeklyBlockInput {
  athleteId: string;
  window: { start: string; end: string; dates: string[] };
  reportDate: string;
  dateBasis: string;
  tier?: string | null;
  sessions?: any[];
  metrics?: any[];
  planSessions?: any[];
  hasActivePlan?: boolean;
  activePlanTitle?: string | null;
}

/**
 * Builds every number the weekly synthesis is allowed to mention. Nothing here
 * depends on the model, and nothing is interpolated: a value the athlete did not
 * record stays null and is named as a gap.
 */
export function buildWeeklyBlock(input: WeeklyBlockInput) {
  const { window, reportDate } = input;
  const sessions = Array.isArray(input.sessions) ? input.sessions : [];
  const metrics = Array.isArray(input.metrics) ? input.metrics : [];
  const planRows = Array.isArray(input.planSessions) ? input.planSessions : [];
  const inWeek = (date: unknown) =>
    typeof date === 'string' && date >= window.start && date <= window.end;

  const weekSessions = sessions
    .filter((s) => inWeek(s?.date))
    .sort((a, b) => (a.date === b.date ? String(a.id).localeCompare(String(b.id)) : a.date < b.date ? -1 : 1));
  const weekMetrics = metrics.filter((m) => inWeek(m?.date));
  // The week is judged against the athlete's own report date, so a running week is
  // never compared like a finished one.
  const partialWeek = reportDate < window.end;
  const daysElapsed = Math.max(1, window.dates.filter((date) => date <= reportDate).length);

  let minutes = 0;
  let minutesCount = 0;
  let distanceKm = 0;
  let distanceCount = 0;
  let load = 0;
  let loadCount = 0;
  let verifiedLoad = 0;
  const bySport = new Map<string, { sport: string; sessions: number; minutes: number; load: number }>();

  for (const session of weekSessions) {
    const mins = sessionMinutes(session);
    const sessionLoadValue = sessionLoad(session);
    if (mins !== null) {
      minutes += mins;
      minutesCount += 1;
    }
    if (finite(session?.distance_km) && session.distance_km > 0) {
      distanceKm += session.distance_km;
      distanceCount += 1;
    }
    if (sessionLoadValue !== null) {
      load += sessionLoadValue;
      loadCount += 1;
      if (session.load_source === 'stream') verifiedLoad += sessionLoadValue;
    }
    const key = sportKey(session);
    const bucket = bySport.get(key) ?? { sport: key, sessions: 0, minutes: 0, load: 0 };
    bucket.sessions += 1;
    if (mins !== null) bucket.minutes += mins;
    if (sessionLoadValue !== null) bucket.load += sessionLoadValue;
    bySport.set(key, bucket);
  }

  const topSessions = weekSessions
    .map((session) => ({ session, load: sessionLoad(session) }))
    .filter((entry) => entry.load !== null && entry.load > 0)
    .sort((a, b) => (b.load as number) - (a.load as number))
    .slice(0, 3)
    .map(({ session, load: sessionLoadValue }) => ({
      session_id: typeof session.id === 'string' ? session.id : null,
      date: session.date,
      sport: sportKey(session),
      minutes: sessionMinutes(session) === null ? null : round(sessionMinutes(session) as number),
      load: round(sessionLoadValue as number),
      share_pct: load > 0 ? round(((sessionLoadValue as number) / load) * 100, 0) : null,
      measured: session.load_source === 'stream',
      planned: Boolean(session.training_plan_session_id),
    }));

  const priorStart = addDays(window.start, -(WEEK_DAYS * BASELINE_WEEKS));
  const priorSessions = sessions.filter(
    (s) => typeof s?.date === 'string' && s.date >= priorStart && s.date < window.start,
  );
  let baselineMinutes = 0;
  let baselineLoad = 0;
  let baselineSessions = 0;
  const weeksWithData: string[] = [];
  for (let i = 0; i < BASELINE_WEEKS; i++) {
    const start = addDays(window.start, -(i + 1) * WEEK_DAYS);
    const end = addDays(start, WEEK_DAYS - 1);
    const rows = priorSessions.filter((s) => s.date >= start && s.date <= end);
    if (rows.length) weeksWithData.push(start);
    baselineSessions += rows.length;
    for (const session of rows) {
      const mins = sessionMinutes(session);
      if (mins !== null) baselineMinutes += mins;
      const sessionLoadValue = sessionLoad(session);
      if (sessionLoadValue !== null) baselineLoad += sessionLoadValue;
    }
  }
  const baselineSufficient = weeksWithData.length >= 3 && baselineSessions >= 4;
  const minutesPerWeek = baselineMinutes > 0 ? round(baselineMinutes / BASELINE_WEEKS) : null;
  const loadPerWeek = baselineLoad > 0 ? round(baselineLoad / BASELINE_WEEKS) : null;
  const baselineDays = BASELINE_WEEKS * WEEK_DAYS;
  // Per-day figures are the only like-for-like comparison while the week is running.
  const minutesPerDay = minutesCount > 0 ? round(minutes / daysElapsed) : null;
  const loadPerDay = loadCount > 0 ? round(load / daysElapsed) : null;
  const baselineMinutesPerDay = baselineMinutes > 0 ? round(baselineMinutes / baselineDays) : null;
  const baselineLoadPerDay = baselineLoad > 0 ? round(baselineLoad / baselineDays) : null;
  const pctDelta = (current: number | null, base: number | null) =>
    baselineSufficient && finite(current) && finite(base) && base > 0
      ? round(((current - base) / base) * 100, 0)
      : null;
  const deltaMinutesPct = pctDelta(minutesCount > 0 ? minutes : null, minutesPerWeek);
  const deltaLoadPct = pctDelta(loadCount > 0 ? load : null, loadPerWeek);
  const deltaMinutesPerDayPct = pctDelta(minutesPerDay, baselineMinutesPerDay);
  const deltaLoadPerDayPct = pctDelta(loadPerDay, baselineLoadPerDay);

  const countStatus = (status: string) => planRows.filter((row) => row?.status === status).length;
  const planAvailable = planRows.length > 0;
  const completed = countStatus('completed');
  const partial = countStatus('partial');
  const skipped = countStatus('skipped');
  const excess = countStatus('excess');
  const modified = countStatus('modified');

  const readiness = weekMetrics.map((m) => m?.readiness_score).filter(finite);
  const sleepHours = weekMetrics.map((m) => m?.sleep_duration_hours).filter(finite);
  const hrvValues = weekMetrics.map((m) => m?.hrv).filter(finite);
  const restingHrValues = weekMetrics.map((m) => m?.resting_hr).filter(finite);
  const recoveryDays = weekMetrics.filter(
    (m) =>
      finite(m?.readiness_score) ||
      finite(m?.sleep_duration_hours) ||
      finite(m?.hrv) ||
      finite(m?.resting_hr),
  ).length;
  const restDays = weekMetrics.filter((m) => m?.confirmed_rest === true).length;
  const recoveryAvailable = recoveryDays >= 3;

  const firstHalf = weekMetrics.filter((m) => m.date < window.dates[3]).map((m) => m?.readiness_score).filter(finite);
  const secondHalf = weekMetrics.filter((m) => m.date >= window.dates[4]).map((m) => m?.readiness_score).filter(finite);
  const readinessTrend =
    firstHalf.length >= 2 && secondHalf.length >= 2
      ? round(mean(secondHalf) - mean(firstHalf), 0)
      : null;
  const recoveryTrend =
    readinessTrend === null ? 'unknown' : readinessTrend >= 3 ? 'improving' : readinessTrend <= -3 ? 'declining' : 'steady';

  const formCandidates = metrics
    .filter((m) => typeof m?.date === 'string' && m.date <= reportDate && finite(m?.calculated_ctl))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  // A day whose fitness chain has not been recalculated yet still carries 0. Take the
  // most recent day that holds a real fitness value so form is never read as zero.
  const formRow = formCandidates.find((m) => (m.calculated_ctl as number) > 0) ?? formCandidates[0] ?? null;
  const loadState = formRow
    ? {
        available: true,
        as_of: formRow.date,
        ctl: round(formRow.calculated_ctl as number, 0),
        atl: finite(formRow.calculated_atl) ? round(formRow.calculated_atl as number, 0) : null,
        tsb: finite(formRow.calculated_tsb) ? round(formRow.calculated_tsb as number, 0) : null,
      }
    : { available: false, as_of: null, ctl: null, atl: null, tsb: null };
  const formState =
    loadState.tsb === null ? 'unknown' : loadState.tsb <= -20 ? 'fatigued' : loadState.tsb >= 5 ? 'fresh' : 'neutral';

  const verifiedSharePct = load > 0 ? round((verifiedLoad / load) * 100, 0) : null;

  const evidenceGaps: string[] = [];
  if (partialWeek) {
    evidenceGaps.push(`This week is in progress (day ${daysElapsed} of ${WEEK_DAYS}); totals are partial.`);
  }
  if (weekSessions.length === 0) {
    evidenceGaps.push('No workouts are recorded for this week.');
  }
  if (!baselineSufficient) {
    evidenceGaps.push(
      `Only ${weeksWithData.length} of the previous ${BASELINE_WEEKS} weeks contain recorded training, so week-on-week comparison is withheld.`,
    );
  }
  if (verifiedSharePct !== null && verifiedSharePct < 100) {
    evidenceGaps.push(
      `Training load is estimated from session averages for ${100 - verifiedSharePct}% of this week's load; zone time is not measured.`,
    );
  }
  if (loadCount === 0 && weekSessions.length > 0) {
    evidenceGaps.push('No session carried a heart-rate or pace input, so weekly training load is unavailable.');
  }
  if (!recoveryAvailable) {
    evidenceGaps.push(
      `Recovery was recorded on ${recoveryDays} of ${WEEK_DAYS} days, so recovery pacing cannot be assessed.`,
    );
  }
  if (!planAvailable) {
    evidenceGaps.push(
      input.hasActivePlan
        ? 'An active plan exists but no sessions are scheduled for this week, so completion against it is not assessed.'
        : 'No training plan is active and no sessions are scheduled for this week, so completion is not assessed.',
    );
  }

  return {
    schema_version: 1,
    athlete_id: input.athleteId,
    week: {
      start: window.start,
      end: window.end,
      dates: window.dates,
      report_date: reportDate,
      date_basis: input.dateBasis,
      partial: partialWeek,
      days_elapsed: daysElapsed,
    },
    constraints: { tier: input.tier || 'conservative' },
    totals: {
      sessions: weekSessions.length,
      minutes: minutesCount > 0 ? round(minutes) : null,
      minutes_count: minutesCount,
      distance_km: distanceCount > 0 ? round(distanceKm, 1) : null,
      load: loadCount > 0 ? round(load) : null,
      load_per_day: loadPerDay,
      minutes_per_day: minutesPerDay,
      load_count: loadCount,
      verified_load_share_pct: verifiedSharePct,
      by_sport: Array.from(bySport.values())
        .map((bucket) => ({
          sport: bucket.sport,
          sessions: bucket.sessions,
          minutes: bucket.minutes > 0 ? round(bucket.minutes) : null,
          load: bucket.load > 0 ? round(bucket.load) : null,
        }))
        .sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0)),
    },
    baseline: {
      weeks: BASELINE_WEEKS,
      weeks_with_data: weeksWithData.length,
      sessions: baselineSessions,
      sufficient: baselineSufficient,
      minutes_per_week: minutesPerWeek,
      load_per_week: loadPerWeek,
      minutes_per_day: minutesPerDay,
      load_per_day: loadPerDay,
      baseline_minutes_per_day: baselineMinutesPerDay,
      baseline_load_per_day: baselineLoadPerDay,
      delta_minutes_pct: deltaMinutesPct,
      delta_load_pct: deltaLoadPct,
      delta_minutes_per_day_pct: deltaMinutesPerDayPct,
      delta_load_per_day_pct: deltaLoadPerDayPct,
    },
    plan: {
      available: planAvailable,
      active_plan: input.hasActivePlan === true,
      active_plan_title: input.activePlanTitle ?? null,
      planned: planRows.length,
      completed,
      partial,
      skipped,
      excess,
      modified,
      completion_pct: planRows.length > 0 ? round((completed / planRows.length) * 100, 0) : null,
      unplanned_sessions: weekSessions.filter((s) => !s?.training_plan_session_id).length,
    },
    recovery: {
      available: recoveryAvailable,
      days_with_data: recoveryDays,
      rest_days: restDays,
      readiness_avg: readiness.length ? round(mean(readiness), 0) : null,
      readiness_days: readiness.length,
      readiness_trend: readinessTrend,
      trend: recoveryTrend,
      sleep_avg_hours: sleepHours.length ? round(mean(sleepHours)) : null,
      sleep_days: sleepHours.length,
      hrv_avg: hrvValues.length ? round(mean(hrvValues), 0) : null,
      hrv_days: hrvValues.length,
      resting_hr_avg: restingHrValues.length ? round(mean(restingHrValues), 0) : null,
      resting_hr_days: restingHrValues.length,
    },
    load_state: { ...loadState, form_state: formState },
    sessions: weekSessions.map((session) => ({
      date: session.date,
      sport: sportKey(session),
      minutes: sessionMinutes(session) === null ? null : round(sessionMinutes(session) as number),
      load: sessionLoad(session) === null ? null : round(sessionLoad(session) as number),
      load_source: session.load_source || 'none',
      planned: Boolean(session.training_plan_session_id),
    })),
    top_sessions: topSessions,
    evidence_gaps: evidenceGaps,
  };
}

const signedPct = (value: number | null) =>
  value === null ? null : `${value > 0 ? '+' : ''}${Math.round(value)}%`;
const hoursOf = (minutes: number | null) => (minutes === null ? null : Math.round((minutes / 60) * 10) / 10);

export function deterministicSections(block: any) {
  const totals = block.totals;
  const plan = block.plan;
  const baseline = block.baseline;
  const recovery = block.recovery;
  const partial = block.week?.partial === true;

  const completedVsPlanned = plan.available
    ? `${plan.completed} of ${plan.planned} planned session${plan.planned === 1 ? '' : 's'} completed${plan.partial ? `, ${plan.partial} partial` : ''}${plan.skipped ? `, ${plan.skipped} skipped` : ''}${plan.modified ? `, ${plan.modified} changed during the week` : ''}.`
    : `${plan.active_plan ? 'Your active plan has no sessions scheduled for this week' : 'No training plan is active for this week'}, so completion is not assessed. ${totals.sessions} session${totals.sessions === 1 ? '' : 's'} recorded.`;

  let loadTrend: string;
  if (!baseline.sufficient) {
    loadTrend = `Only ${baseline.weeks_with_data} of the previous ${baseline.weeks} weeks contain recorded training, so week-on-week load is not compared. This week carried ${totals.load === null ? 'no recorded load' : `${Math.round(totals.load)} load`} across ${totals.sessions} session${totals.sessions === 1 ? '' : 's'}.`;
  } else if (totals.load === null) {
    loadTrend = 'No session this week carried a heart-rate or pace input, so weekly load cannot be compared.';
  } else if (partial) {
    loadTrend =
      baseline.delta_load_per_day_pct === null
        ? 'The week is still in progress, so load is not compared with a full week yet.'
        : `So far this week averages ${Math.round(totals.load_per_day ?? 0)} load per day, ${signedPct(baseline.delta_load_per_day_pct)} against your four-week average of ${Math.round(baseline.baseline_load_per_day ?? 0)} per day.`;
  } else {
    loadTrend = `Weekly load is ${signedPct(baseline.delta_load_pct) ?? 'unchanged'} against your ${baseline.weeks}-week average of ${Math.round(baseline.load_per_week ?? 0)} per week.`;
  }

  const recoveryPace = !recovery.available
    ? `Recovery was recorded on ${recovery.days_with_data} of ${WEEK_DAYS} days, so recovery pacing cannot be assessed.`
    : `Readiness averaged ${recovery.readiness_avg ?? 'not recorded'}${recovery.readiness_avg === null ? '' : ` across ${recovery.readiness_days} day${recovery.readiness_days === 1 ? '' : 's'}`}${recovery.readiness_trend === null ? '' : ` and ${recovery.readiness_trend > 0 ? 'rose' : recovery.readiness_trend < 0 ? 'fell' : 'held'} ${Math.abs(recovery.readiness_trend)} points across the week`}. Form (TSB) sits at ${block.load_state.tsb === null ? 'not calculated' : block.load_state.tsb}.`;

  return { completed_vs_planned: completedVsPlanned, load_trend: loadTrend, recovery_pace: recoveryPace };
}

/**
 * Steps the recorded week supports on its own, used when the model returns none.
 * Each one names the field it follows from, so nothing here is a general tip.
 */
export function deterministicNextSteps(block: any) {
  const totals = block.totals;
  const plan = block.plan;
  const baseline = block.baseline;
  const recovery = block.recovery;
  const state = block.load_state || {};
  const steps: { action: string; basis: string; kind: 'observation' | 'inference' }[] = [];

  if (state.form_state === 'fatigued') {
    steps.push({
      action: `Keep the next session easy while form (TSB ${state.tsb}) stays below -20.`,
      basis: 'load_state.form_state',
      kind: 'inference',
    });
  }
  if (!recovery.available) {
    steps.push({
      action: 'Record sleep, HRV or resting heart rate on more days before changing the training pattern.',
      basis: 'recovery.days_with_data',
      kind: 'inference',
    });
  }
  if (plan.available) {
    const remaining = Math.max(0, plan.planned - plan.completed - plan.partial);
    if (remaining > 0) {
      steps.push({
        action: `Complete the remaining ${remaining} planned session${remaining === 1 ? '' : 's'} before adding load.`,
        basis: 'plan.completion_pct',
        kind: 'inference',
      });
    }
  } else if (plan.active_plan) {
    steps.push({
      action: "Put this week's sessions on the calendar from your active plan so completion can be tracked.",
      basis: 'plan.active_plan',
      kind: 'inference',
    });
  }
  if (
    baseline.sufficient &&
    baseline.delta_load_per_day_pct !== null &&
    baseline.delta_load_per_day_pct >= 25 &&
    state.form_state !== 'fresh'
  ) {
    steps.push({
      action: 'Hold daily load where it is for the rest of the week rather than adding another hard session.',
      basis: 'baseline.delta_load_per_day_pct',
      kind: 'inference',
    });
  }
  if (totals.sessions > 0 && totals.load_count === 0) {
    steps.push({
      action: 'Add heart rate or pace to your recordings so weekly load can be measured.',
      basis: 'totals.load_count',
      kind: 'inference',
    });
  }
  if (!baseline.sufficient && totals.sessions > 0) {
    steps.push({
      action: 'Keep recording as you are; week-on-week comparison needs three of the last four weeks.',
      basis: 'baseline.weeks_with_data',
      kind: 'inference',
    });
  }
  if (!steps.length && totals.sessions > 0 && recovery.available) {
    steps.push({
      action:
        plan.available && plan.completed === plan.planned
          ? "Keep this week's pattern: every planned session was completed and recovery was recorded through the week."
          : "Keep this week's pattern: nothing in the recorded data argues for a change.",
      basis: plan.available && plan.completed === plan.planned ? 'plan.completion_pct' : 'baseline.delta_load_per_day_pct',
      kind: plan.available && plan.completed === plan.planned ? 'observation' : 'inference',
    });
  }
  return steps.slice(0, 2);
}

export function deterministicSynthesis(block: any) {
  const totals = block.totals;
  const baseline = block.baseline;
  const partial = block.week?.partial === true;
  const sections = deterministicSections(block);
  const hours = hoursOf(totals.minutes);
  const partialComparison =
    partial && baseline.delta_load_per_day_pct !== null
      ? `, load ${signedPct(baseline.delta_load_per_day_pct)} per day against your four-week average`
      : !partial && baseline.delta_load_pct !== null
        ? `, load ${signedPct(baseline.delta_load_pct)} against your ${baseline.weeks}-week average`
        : '';
  const headline =
    totals.sessions === 0
      ? 'No workouts are recorded for this week yet.'
      : partial
        ? `${totals.sessions} session${totals.sessions === 1 ? '' : 's'}${hours === null ? '' : `, ${hours}h`} so far this week${partialComparison}.`
        : `${totals.sessions} session${totals.sessions === 1 ? '' : 's'}${hours === null ? '' : `, ${hours}h`} recorded${partialComparison}.`;
  const narrative = [sections.completed_vs_planned, sections.load_trend, sections.recovery_pace]
    .filter(Boolean)
    .join(' ');
  return {
    headline,
    narrative: narrative.slice(0, 900),
    ...sections,
    // Gaps are reported once, in evidence_gaps. They are not recycled as "attention"
    // items, which would say the same thing twice on the card.
    improving: [] as any[],
    attention: [] as any[],
    next_week: deterministicNextSteps(block),
  };
}

export const BASIS_PREFIXES = ['week.', 'totals.', 'baseline.', 'plan.', 'recovery.', 'load_state.', 'sessions.'];

const SECTION_REQUIREMENTS: Record<string, (block: any) => boolean> = {
  completed_vs_planned: (block) => block.plan?.available === true,
  load_trend: (block) => block.baseline?.sufficient === true,
  recovery_pace: (block) => block.recovery?.available === true,
};

const PREFIX_REQUIREMENTS: Record<string, (block: any) => boolean> = {
  'baseline.': (block) => block.baseline?.sufficient === true,
  'plan.': (block) => block.plan?.available === true,
  'recovery.': (block) => block.recovery?.available === true,
  'load_state.': (block) => block.load_state?.available === true,
};

/** A claim is only allowed when its basis is a real block field the athlete has. */
export function basisAllowed(basis: unknown, block: any): boolean {
  if (typeof basis !== 'string') return false;
  const value = basis.trim();
  const prefix = BASIS_PREFIXES.find((candidate) => value.startsWith(candidate));
  if (!prefix) return false;
  // A running week cannot be compared as a whole against finished weeks: only the
  // per-day baseline fields are like-for-like until the week closes.
  if (
    block?.week?.partial === true &&
    (value === 'baseline.delta_load_pct' || value === 'baseline.delta_minutes_pct')
  ) {
    return false;
  }
  const requirement = PREFIX_REQUIREMENTS[prefix];
  return requirement ? requirement(block) : true;
}

function screenedItems(list: unknown, block: any, limit: number) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      const text = typeof item?.text === 'string' ? item.text.trim().slice(0, 320) : '';
      if (!text || !basisAllowed(item?.basis, block)) return null;
      return { text, basis: String(item.basis).trim().slice(0, 80) };
    })
    .filter(Boolean)
    .slice(0, limit) as { text: string; basis: string }[];
}

function screenedSteps(list: unknown, block: any, limit: number) {
  if (!Array.isArray(list)) return [];
  return list
    .map((step) => {
      const action = typeof step?.action === 'string' ? step.action.trim().slice(0, 240) : '';
      if (!action || !basisAllowed(step?.basis, block)) return null;
      return {
        action,
        basis: String(step.basis).trim().slice(0, 80),
        kind: step?.kind === 'observation' ? ('observation' as const) : ('inference' as const),
      };
    })
    .filter(Boolean)
    .slice(0, limit) as { action: string; basis: string; kind: 'observation' | 'inference' }[];
}

function screenedSection(value: unknown, key: string, block: any): string | null {
  const requirement = SECTION_REQUIREMENTS[key];
  if (requirement && !requirement(block)) return null;
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 500) : null;
}

/**
 * Applies the evidence gate to a model answer. Anything unsupported is removed
 * here, and the deterministic section for that slot is kept instead.
 */
export function screenSynthesis(candidate: any, block: any) {
  const sections = {
    completed_vs_planned: screenedSection(candidate?.completed_vs_planned, 'completed_vs_planned', block),
    load_trend: screenedSection(candidate?.load_trend, 'load_trend', block),
    recovery_pace: screenedSection(candidate?.recovery_pace, 'recovery_pace', block),
  };
  const headline =
    typeof candidate?.headline === 'string' && candidate.headline.trim()
      ? candidate.headline.trim().slice(0, 200)
      : null;
  const narrative =
    typeof candidate?.narrative === 'string' && candidate.narrative.trim()
      ? candidate.narrative.trim().slice(0, 900)
      : null;
  const improving = screenedItems(candidate?.improving, block, 3);
  const attention = screenedItems(candidate?.attention, block, 3);
  const nextWeek = screenedSteps(candidate?.next_week, block, 3);
  const dropped =
    (candidate?.headline && !headline ? 1 : 0) +
    (candidate?.narrative && !narrative ? 1 : 0) +
    Object.values(sections).filter((value, index) =>
      value === null && typeof candidate?.[Object.keys(sections)[index]] === 'string',
    ).length;
  return { headline, narrative, ...sections, improving, attention, next_week: nextWeek, dropped };
}

/** Deterministic content first; the model only fills a slot the data supports. */
export function mergeSynthesis(block: any, screened: any) {
  const base = deterministicSynthesis(block);
  const merged = {
    headline: screened?.headline || base.headline,
    narrative: screened?.narrative || base.narrative,
    completed_vs_planned: screened?.completed_vs_planned || base.completed_vs_planned,
    load_trend: screened?.load_trend || base.load_trend,
    recovery_pace: screened?.recovery_pace || base.recovery_pace,
    improving: screened?.improving?.length ? screened.improving : base.improving,
    attention: screened?.attention?.length ? screened.attention : base.attention,
    next_week: screened?.next_week?.length ? screened.next_week : base.next_week,
  };
  const usedModel = Boolean(
    screened?.headline || screened?.narrative || screened?.improving?.length || screened?.next_week?.length,
  );
  return { ...merged, source: usedModel ? 'llm_screened' : 'deterministic' };
}

export const SYNTHESIS_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    narrative: { type: 'string' },
    completed_vs_planned: { type: 'string' },
    load_trend: { type: 'string' },
    recovery_pace: { type: 'string' },
    improving: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, basis: { type: 'string' } },
        required: ['text', 'basis'],
      },
    },
    attention: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, basis: { type: 'string' } },
        required: ['text', 'basis'],
      },
    },
    next_week: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          action: { type: 'string' },
          basis: { type: 'string' },
          kind: { type: 'string', enum: ['observation', 'inference'] },
        },
        required: ['action', 'basis', 'kind'],
      },
    },
  },
  required: ['headline', 'narrative'],
};

export function buildSynthesisPrompt(block: any) {
  const observations = {
    week: block.week,
    constraints: block.constraints,
    totals: block.totals,
    baseline: block.baseline,
    plan: block.plan,
    recovery: block.recovery,
    load_state: block.load_state,
    sessions: block.sessions,
    evidence_gaps: block.evidence_gaps,
  };
  return `Write one weekly training synthesis for this endurance athlete. Connect the week's pattern to what to consider next week. Do not restate each session and do not praise in general terms.

Use ONLY the observations below. Every claim must carry a "basis" naming the exact field it rests on, using one of these prefixes: week., totals., baseline., plan., recovery., load_state., sessions.

Hard rules:
- Only call load measured when the field says load_source is "stream". A "summary" load is an estimate and must be described as one.
- If baseline.sufficient is false, do not compare with previous weeks at all, in any field.
- If recovery.available is false, do not comment on recovery, readiness, sleep, HRV or resting heart rate.
- If plan.available is false, do not assess plan completion.
- If week.partial is true, describe the week as in progress and treat totals as partial. Never compare totals.load or totals.minutes with baseline.load_per_week or baseline.minutes_per_week; compare baseline.load_per_day and baseline.delta_load_per_day_pct instead.
- If plan.active_plan is true and plan.available is false, the athlete has an active plan with no sessions scheduled this week: say that, never "no plan".
- No medical diagnosis, no injury prediction, no medication advice, no promised race outcome.
- Respect constraints.tier when suggesting next week: conservative means hold the current pattern unless recovery is clearly holding.
- When evidence_gaps lists something, say what is missing instead of filling it in.

Output JSON:
- headline: one sentence, max 140 characters, the week's verdict.
- narrative: 2-3 sentences, max 500 characters, each resting on a listed field.
- completed_vs_planned, load_trend, recovery_pace: one sentence each, or an empty string when that evidence is unavailable.
- improving: 1-3 items {text, basis} that the recorded data supports.
- attention: 0-3 items {text, basis} for what is uncertain or worth watching.
- next_week: 1-3 items {action, basis, kind} where kind is "observation" when the step follows directly from a recorded value and "inference" when it is a judgement drawn from it. Always return at least one step when any evidence exists, and keep it proportionate to constraints.tier.

OBSERVATIONS: ${JSON.stringify(observations)}`;
}