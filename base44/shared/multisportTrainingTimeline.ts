import { isWorkoutSport } from './workoutSports.ts';

// A common descriptive eight-week timeline for running, cycling, swimming and
// other sports. It does not estimate fitness, fatigue, recovery or injury risk.
// Each session's minutes can enter only one category; triathlon sessions are
// "other" unless the recording is explicitly split into its component sports.
const DAY_MS = 86_400_000;
const WEEK_COUNT = 8;
const RUN = new Set(['running','trail_running']);
const RIDE = new Set(['cycling','mountain_biking','e_bike']);
const GROUPS = ['all','running','cycling','swimming','other'] as const;
type Group = typeof GROUPS[number];
function dayUTC(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const stamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === value
    ? stamp : null;
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const round = (n: number) => Math.round(n * 10) / 10;
function groupFor(sport: string): Exclude<Group,'all'> {
  return RUN.has(sport) ? 'running' : RIDE.has(sport) ? 'cycling'
    : sport === 'swimming' ? 'swimming' : 'other';
}
function identity(row: any): string | null {
  if (typeof row.source_provider === 'string' &&
      typeof row.provider_activity_id === 'string' &&
      row.provider_activity_id.trim().length > 0) {
    return JSON.stringify([row.source_provider.trim().toLowerCase(),row.provider_activity_id.trim()]);
  }
  if (typeof row.original_recording_sha256 === 'string' &&
      /^[a-f0-9]{64}$/i.test(row.original_recording_sha256))
    return 'file:' + row.original_recording_sha256.toLowerCase();
  return null;
}
export function buildMultisportTrainingTimeline(sessions: unknown, date: string) {
  const today = dayUTC(date);
  if (today === null || !Array.isArray(sessions)) {
    return {state:'unavailable' as const,reason:'invalid_history_or_date'};
  }
  const identities = new Map<string,Set<string>>();
  for (const row of sessions) {
    if (!row || typeof row.id !== 'string' || !row.id) continue;
    const key = identity(row);
    if (!key) continue;
    if (!identities.has(key)) identities.set(key,new Set());
    identities.get(key)!.add(row.id);
  }
  const colliding = new Set<string>();
  for (const ids of identities.values()) if (ids.size > 1) {
    for (const id of ids) colliding.add(id);
  }
  const weeks=Array.from({length:WEEK_COUNT},(_,age)=>{
    const buckets:Record<Group,{sessions:number;minutes:number;days:Set<string>}> = {} as any;
    for (const group of GROUPS) buckets[group]={sessions:0,minutes:0,days:new Set()};
    return {weeks_ago:age,buckets};
  });
  const seen = new Set<string>();
  let excludedInvalid=0, excludedCollisions=0, duplicateIds=0, missingSource=0;
  for (const row of sessions) {
    if (!row || typeof row.id !== 'string' || !row.id) continue;
    const stamp=dayUTC(row.date);
    if (stamp === null || stamp > today || stamp < today-55*DAY_MS) continue;
    if (seen.has(row.id)) {duplicateIds++;continue;}
    seen.add(row.id);
    if (colliding.has(row.id)) {excludedCollisions++;continue;}
    const minutes=finite(row.duration_seconds)
      ? row.duration_seconds / 60 : row.duration_minutes;
    if (!finite(minutes) || minutes<=0 || minutes>720 || !isWorkoutSport(row.sport)) {
      excludedInvalid++;continue;
    }
    if (!identity(row)) missingSource++;
    const week=weeks[Math.floor((today-stamp)/DAY_MS/7)];
    const group=groupFor(row.sport);
    for (const name of ['all',group] as Group[]) {
      const bucket=week.buckets[name];
      bucket.sessions++;bucket.minutes+=minutes;bucket.days.add(row.date);
    }
  }
  const timeline=weeks.map(week=>({
    weeks_ago:week.weeks_ago,
    ...Object.fromEntries(GROUPS.map(name=>[name,{
      sessions:week.buckets[name].sessions,
      recorded_minutes:round(week.buckets[name].minutes),
      observed_days:week.buckets[name].days.size,
    }])),
  }));
  // Four-week comparisons are only reported when three different recorded
  // weeks and at least six observed workout dates exist in EACH period.
  // A zero in a week is unknown activity coverage, never a confirmed rest.
  const weeklyPattern = Object.fromEntries(GROUPS.map(name=>{
    const recent=timeline.slice(0,4).map(w=>(w as any)[name]);
    const prior=timeline.slice(4,8).map(w=>(w as any)[name]);
    const aggregate=(rows:typeof recent)=>({
      recorded_minutes:round(rows.reduce((n,r)=>n+r.recorded_minutes,0)),
      weeks_with_saved_sessions:rows.filter(r=>r.sessions>0).length,
      observed_workout_days:rows.reduce((n,r)=>n+r.observed_days,0),
    });
    const recentFour=aggregate(recent),priorFour=aggregate(prior);
    const enough=recentFour.weeks_with_saved_sessions>=3 &&
      priorFour.weeks_with_saved_sessions>=3 &&
      recentFour.observed_workout_days>=6 && priorFour.observed_workout_days>=6 &&
      priorFour.recorded_minutes>0 &&
      excludedInvalid===0 && excludedCollisions===0 &&
      duplicateIds===0 && missingSource===0;
    return [name,{
      state:enough?'descriptive_only':'insufficient_observed_history',
      recent_four_weeks:recentFour,
      prior_four_weeks:priorFour,
      recorded_minutes_change_percent:enough
        ?round((recentFour.recorded_minutes/priorFour.recorded_minutes-1)*100):null,
      fitness_change:'not_established',
    }];
  }));
  return {
    state:'observational_only' as const,schema_version:1,
    time_basis:'UTC_calendar_day',reference_date:date,
    weeks:timeline,
    weekly_pattern:weeklyPattern,
    groups:[...GROUPS],
    exclusions:{invalid_sessions:excludedInvalid,colliding_recordings:excludedCollisions,
      duplicate_row_ids:duplicateIds,sessions_missing_source_identity:missingSource},
    completeness:'saved_workouts_only' as const,
    limits:[
      'Recorded minutes are not fitness, fatigue, recovery or injury risk.',
      'Unobserved days may represent missing imports, not actual rest.',
      'Conflicting provider recording identities are excluded rather than double counted.',
      'Multi-sport sessions without separate sport recordings remain in Other.',
    ],
  };
}
