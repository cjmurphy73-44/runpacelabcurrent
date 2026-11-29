import { compareMatchedEffort } from './efficiencyComparisons.ts';

// Longitudinal, descriptive assessment over 8 complete seven-day buckets.
// Never equate a training-load or pace observation with physiologic fitness.
// A coaching restriction is a context flag, not diagnosis or clearance.
const DAY = 86400000;
const RESTRICTED = new Set(['running','trail_running','treadmill_running']);
function utcDay(s: unknown): number | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0,10) === s ? t : null;
}
const num = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const round = (n: number) => Number(n.toFixed(1));

export function classifyCoachingInterruption(messages: unknown, date: string) {
  const now = utcDay(date);
  if (!Array.isArray(messages) || now === null) return { state: 'context_unavailable' as const };
  let flagged = 0;
  for (const m of messages) {
    const when = Date.parse(m?.created_date || '');
    if (!Number.isFinite(when) || when > now + DAY || when < now - 56*DAY ||
      typeof m?.content_text !== 'string') continue;
    if (!['coach','athlete_reply','micro_adjustment','performance_summary'].includes(m.message_type)) continue;
    // Coarse potential flags, not evidence of medical diagnosis or actual rest.
    if (/\b(injur(?:y|ed)|rehab|physio|pause running|no running|stop running|return.to.run|stress fracture|cross.train)\b/i.test(m.content_text)) flagged++;
  }
  return { state: flagged ? 'possible_interruption_context' as const : 'no_recent_restriction_mention' as const,
    evidence_category: flagged ? 'coaching_conversation_mention' : 'no_verified_reason',
    // Never return quotations, dates, diagnoses or individual messages.
    certainty: 'unverified_reason' as const };
}

export function longitudinalRunningResponse(
  sessions: unknown, referenceDay: string,
  context: { state: string } = {state:'context_unavailable'},
  options: { historyComplete?: boolean; coachSourceComplete?: boolean } = {},
) {
  const today = utcDay(referenceDay);
  if (today === null || !Array.isArray(sessions)) return { state: 'unavailable', reason: 'invalid_history_or_date' };
  const seen = new Set<string>();
  const weeks = Array.from({length:8},(_,i)=>({
    index:i, saved_sessions:0, distinct_days:new Set<string>(), recorded_minutes:0,
    recorded_distance_km:0, stream_verified_sessions:0, summary_only_sessions:0,
  }));
  let excludedInvalid=0, excludedDuplicates=0, excludedUnknownSource=0;
  const comparison: any[] = [];
  for (const row of sessions) {
    if (!row || !RESTRICTED.has(row.sport) || typeof row.id !== 'string' || !row.id) continue;
    const day = utcDay(row.date);
    if (day === null || day > today || day < today-55*DAY) continue;
    if (seen.has(row.id)) {excludedDuplicates++; continue;}
    seen.add(row.id);
    const minutes = num(row.duration_seconds) ? row.duration_seconds / 60 : row.duration_minutes;
    if (!num(minutes) || minutes <= 0 || minutes > 720) {excludedInvalid++; continue;}
    const bucket = Math.floor((today-day)/DAY/7);
    const w = weeks[bucket];
    w.saved_sessions++; w.distinct_days.add(row.date); w.recorded_minutes+=minutes;
    if (num(row.distance_km) && row.distance_km>0 && row.distance_km < 300) w.recorded_distance_km+=row.distance_km;
    if (row.load_source === 'stream' && num(row.load_coverage_pct) &&
       row.load_coverage_pct>=80 && row.load_coverage_pct<=100) {
      w.stream_verified_sessions++;
    } else if (row.load_source === 'summary') w.summary_only_sessions++;
    else excludedUnknownSource++;
    comparison.push(row);
  }
  const series=weeks.map(w=>({
    weeks_ago:w.index,
    saved_sessions:w.saved_sessions,
    distinct_running_days:w.distinct_days.size,
    recorded_minutes:round(w.recorded_minutes),
    recorded_distance_km:round(w.recorded_distance_km),
    stream_verified_sessions:w.stream_verified_sessions,
    summary_only_sessions:w.summary_only_sessions,
    unobserved_days:7-w.distinct_days.size,
  }));
  const recent=series.slice(0,4), older=series.slice(4);
  const total=(rows:typeof series)=>rows.reduce((n,r)=>n+r.recorded_minutes,0);
  const unique=(rows:typeof series)=>rows.reduce((n,r)=>n+r.distinct_running_days,0);
  const complete=options.historyComplete !== false && options.coachSourceComplete !== false &&
    context.state !== 'context_unavailable';
  const enough = recent.filter(w=>w.distinct_running_days>=1).length>=3 &&
    older.filter(w=>w.distinct_running_days>=1).length>=3 &&
    unique(recent)>=6 && unique(older)>=6 && excludedInvalid===0 && complete;
  const change= enough && total(older)>0
    ? round((total(recent)/total(older)-1)*100) : null;
  const summary= change===null ? 'insufficient_observed_history'
    : change<0 ? 'recorded_running_volume_lower' : change>0
    ? 'recorded_running_volume_higher' : 'recorded_running_volume_unchanged';
  // Matched-effort only for genuine road running and verified dense HR coverage.
  const matched=compareMatchedEffort(comparison,referenceDay,'running');
  return {
    state:'observational_only' as const, schema_version:1, as_of:referenceDay,
    weeks:series, summary,
    recent_four_week_minutes:round(total(recent)),
    prior_four_week_minutes:round(total(older)),
    recorded_volume_change_percent:change,
    interruption_context: context.state,
    continuity: {
      observed_running_days:series.reduce((n,w)=>n+w.distinct_running_days,0),
      missing_days_are_unknown:true,
      invalid_sessions:excludedInvalid, duplicate_ids:excludedDuplicates,
      no_verified_source:excludedUnknownSource,
      history_complete: options.historyComplete !== false,
      coach_context_complete: options.coachSourceComplete !== false,
    },
    matched_effort: matched,
    capability_change: matched.state==='descriptive_only'?'descriptive_pace_hr_association':'not_established',
    fitness_change:'not_established',
    clearance:'not_established',
    uncertainty:[
      'Calendar gaps are not verified recovery or inactivity.',
      'A recorded training decline may be intentional; medical and rehabilitation causes cannot be inferred.',
      'Changes in pace at similar HR do not isolate aerobic adaptation from heat, grade, terrain, fatigue or sensor effects.',
      'Training-load and duration trends are not direct fitness measurements or clearance to progress.',
    ],
  };
}
