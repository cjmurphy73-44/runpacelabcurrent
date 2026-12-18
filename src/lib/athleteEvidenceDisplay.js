// Presentation contract for read-only, owner-scoped athlete evidence.
// Never interpret missing workouts as rest, or modelled load as measured fitness.
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const TIMELINE_GROUPS = ["all", "running", "cycling", "swimming", "other"];
function parseSportComparisons(payload, audit) {
  const matches=payload?.matched_efforts;
  if (!matches || !audit || audit.conflicting_recording_identity===true ||
      audit.counts?.collisions>0 || audit.counts?.suspicious_coverage>0) return [];
  const result=[];
  for (const sport of ["running","cycling","swimming"]) {
    const compared=matches[sport];
    if (compared?.state!=="descriptive_only" || compared.sport!==sport ||
        (sport==="swimming" && compared.quality!=="recorded_session_summaries_only")) continue;
    const swimming=sport==="swimming";
    const metric=swimming?"recorded_seconds_per_100m":
      sport==="cycling"?"average_power_watts":"average_speed_mps";
    if (compared.metric!==metric) continue;
    const older=swimming?compared.older?.median_seconds_per_100m:
      compared.older?.median_metric;
    const recent=swimming?compared.recent?.median_seconds_per_100m:
      compared.recent?.median_metric;
    const change=swimming?compared.recorded_pace_change_percent:
      compared.relative_change_percent;
    if (![older,recent,change].every(finite) || older<=0||recent<=0 ||
        Math.abs(change)>200 || !Number.isInteger(compared.older?.distinct_days) ||
        !Number.isInteger(compared.recent?.distinct_days) ||
        compared.older.distinct_days<3||compared.recent.distinct_days<3) continue;
    result.push({sport,metric,older,recent,change,
      quality:swimming?"Recorded session pace, environmental conditions unknown":
        "Matched heart rate and duration; terrain and device effects unknown"});
  }
  return result;
}
function parseLoadBreakdown(history) {
  const loads = history?.load_by_unit;
  if (history?.state !== "available" || !loads || typeof loads !== "object") return null;
  const units = {};
  for (const key of ["trimp", "tss"]) {
    const entry = loads[key];
    if (!entry || !finite(entry.total) || entry.total < 0 ||
        entry.total > 1_000_000 || !Number.isInteger(entry.sessions) ||
        entry.sessions < 0 || entry.sessions > 2000) return null;
    const counts = ["stream", "estimated", "unspecified"].map(name=>entry[name]);
    if (counts.some(n=>!Number.isInteger(n) || n<0 || n>2000) ||
        counts.reduce((sum,n)=>sum+n,0)!==entry.sessions) return null;
    units[key] = { total:entry.total, sessions:entry.sessions,
      sourceReported:entry.stream, summaryEstimated:entry.estimated,
      unknownSource:entry.unspecified };
  }
  const unknown = loads.unknown;
  if (!Number.isInteger(unknown) || unknown < 0 || unknown > 2000) return null;
  return { units, windowDays:28, unknownSessions:unknown };
}
function parseMultisportTimeline(timeline) {
  if (!timeline || timeline.state !== "observational_only" ||
      timeline.schema_version !== 1 || timeline.completeness !== "saved_workouts_only" ||
      !Array.isArray(timeline.weeks) || timeline.weeks.length !== 8 ||
      !Array.isArray(timeline.groups) ||
      timeline.groups.length !== TIMELINE_GROUPS.length ||
      TIMELINE_GROUPS.some(group => !timeline.groups.includes(group))) return null;
  const weeks = timeline.weeks.map(week => {
    if (!Number.isInteger(week?.weeks_ago) || week.weeks_ago < 0 || week.weeks_ago > 7) return null;
    const result = { age: week.weeks_ago };
    for (const group of TIMELINE_GROUPS) {
      const bucket = week[group];
      if (!bucket || !Number.isInteger(bucket.sessions) || bucket.sessions < 0 ||
          bucket.sessions > 2000 || !finite(bucket.recorded_minutes) ||
          bucket.recorded_minutes < 0 || bucket.recorded_minutes > 10080 ||
          !Number.isInteger(bucket.observed_days) ||
          bucket.observed_days < 0 || bucket.observed_days > 7 ||
          bucket.observed_days > bucket.sessions) return null;
      result[group] = {
        sessions: bucket.sessions,
        minutes: bucket.recorded_minutes,
        days: bucket.observed_days,
      };
    }
    if (Math.abs(result.all.minutes -
        (result.running.minutes + result.cycling.minutes +
        result.swimming.minutes + result.other.minutes)) > 0.3 ||
        result.all.sessions !== result.running.sessions + result.cycling.sessions +
          result.swimming.sessions + result.other.sessions) return null;
    return result;
  });
  if (weeks.some(week => week === null) ||
      new Set(weeks.map(week => week.age)).size !== 8) return null;
  const exclusions = timeline.exclusions;
  if (!exclusions || ["invalid_sessions", "colliding_recordings", "duplicate_row_ids",
    "sessions_missing_source_identity"].some(key =>
      !Number.isInteger(exclusions[key]) || exclusions[key] < 0 || exclusions[key] > 2000))
    return null;
  return { weeks: weeks.sort((a,b)=>b.age-a.age), exclusions };
}
function isVerifiedEvidence(payload) {
  return payload?.state === "observational_only" && payload.schema_version === 5 &&
    payload.privacy?.journal_included === false && payload.privacy?.coach_access_to_journal === false;
}

const RECOVERY_FIELDS = [
  { key: "hrv", label: "HRV", unit: "ms", min: 0, max: 500 },
  { key: "resting_hr", label: "Resting heart rate", unit: "bpm", min: 25, max: 180 },
  { key: "sleep_duration_hours", label: "Sleep duration", unit: "h", min: 0, max: 24 },
];
const RECOVERY_DIRECTIONS = {
  above_recent_baseline: "Above your recent median",
  below_recent_baseline: "Below your recent median",
  within_usual_variation: "Within your usual variation",
};

function utcDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const timestamp = Date.parse(value + "T00:00:00.000Z");
  return finite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : NaN;
}

function parseRecoveryPatterns(payload) {
  const report = payload.recovery_patterns;
  if (report?.state !== "observational_only" || report.recent_window_days !== 7 ||
      report.baseline_window_days !== 28) return null;
  const directions = {
    above_prior_baseline: "Above your earlier median",
    below_prior_baseline: "Below your earlier median",
    within_usual_variation: "Within your usual recorded variation",
  };
  return RECOVERY_FIELDS.map(({key,label,unit,min,max}) => {
    const row = report.channels?.[key];
    const unavailable = {label,unit,state:"unavailable"};
    if (!row || !Number.isInteger(row.recent_days) || row.recent_days < 0 || row.recent_days > 7 ||
        !Number.isInteger(row.baseline_days) || row.baseline_days < 0 || row.baseline_days > 28 ||
        !Number.isInteger(row.conflicting_days) || row.conflicting_days < 0 ||
        row.recent_days + row.baseline_days + row.conflicting_days > 35) return unavailable;
    const counts = {recentDays:row.recent_days,baselineDays:row.baseline_days,conflicts:row.conflicting_days};
    if (row.state === "insufficient_observations" && (row.recent_days < 4 || row.baseline_days < 14))
      return {label,unit,state:"building",...counts};
    const valid = n => finite(n) && n > 0 && n >= min && n <= max;
    if (row.state !== "descriptive_only" || row.recent_days < 4 || row.baseline_days < 14 ||
        !valid(row.recent_median) || !valid(row.baseline_median) ||
        !finite(row.difference) || Math.abs(row.difference-(row.recent_median-row.baseline_median)) > 0.021 ||
        !Object.hasOwn(directions,row.direction) ||
        (row.direction === "above_prior_baseline" && row.recent_median <= row.baseline_median) ||
        (row.direction === "below_prior_baseline" && row.recent_median >= row.baseline_median)) return unavailable;
    return {label,unit,state:"compared",...counts,recent:row.recent_median,
      baseline:row.baseline_median,description:directions[row.direction]};
  });
}

export function interpretRecoveryEvidence(payload) {
  const history = payload?.history;
  const today = utcDay(payload?.reference_date);
  if (!isVerifiedEvidence(payload) || payload.time_basis !== "UTC_calendar_day" ||
      payload.data_sources?.recovery !== "owner_scoped" || history?.state !== "available" ||
      history.schema_version !== 1 || history.as_of !== payload.reference_date || !finite(today)) {
    return { state: "unavailable", metrics: [] };
  }
  const metrics = RECOVERY_FIELDS.map(({ key, label, unit, min, max }) => {
    const row = history.recovery?.[key];
    const metric = { label, unit };
    const unavailable = { ...metric, state: "unavailable" };
    if (row?.state === "missing_recent_measurement") return { ...metric, state: "missing" };
    const observed = utcDay(row?.observed_on);
    if (observed !== today && observed !== today - 86_400_000) return unavailable;
    const observedOn = row.observed_on;
    if (row.state === "conflicting_recent_measurements") return { ...metric, state: "conflicting", observedOn };
    const valid = value => finite(value) && value > 0 && value >= min && value <= max;
    if (!valid(row.value)) return unavailable;
    if (row.state === "insufficient_personal_baseline" && row.required_days === 7 &&
        Number.isInteger(row.baseline_days) && row.baseline_days >= 0 && row.baseline_days < 7) {
      return { ...metric, state: "building", observedOn, value: row.value, days: row.baseline_days };
    }
    if (row.state === "descriptive_only" && valid(row.baseline) &&
        Number.isInteger(row.samples) && row.samples >= 7 && row.samples <= 28 &&
        Object.hasOwn(RECOVERY_DIRECTIONS, row.direction)) {
      return { ...metric, state: "compared", observedOn, value: row.value, days: row.samples,
        baseline: row.baseline, description: RECOVERY_DIRECTIONS[row.direction] };
    }
    return unavailable;
  });
  return { state: "available", metrics, patterns: parseRecoveryPatterns(payload), asOf: payload.reference_date };
}

export function interpretAthleteEvidence(payload) {
  if (!isVerifiedEvidence(payload)) {
    return { state: "unavailable", reason: "unverified_science_contract" };
  }
  const observed = payload.longitudinal_running;
  const gate = payload.science_evidence_gate;
  const audit = payload.workout_provenance;
  if (observed?.state !== "observational_only" ||
      !Array.isArray(observed.weeks) || observed.weeks.length !== 8 ||
      !gate || gate.state !== "evidence_bound" ||
      audit?.state !== "source_metadata_audit_only") {
    return { state: "unavailable", reason: "incomplete_science_contract" };
  }
  const weeks = observed.weeks.map(w => ({
    age: w.weeks_ago,
    minutes: w.recorded_minutes,
    days: w.distinct_running_days,
    distance: w.recorded_distance_km,
  }));
  if (weeks.some(w => !Number.isInteger(w.age) || w.age < 0 || w.age > 7 ||
      !finite(w.minutes) || w.minutes < 0 || w.minutes > 10080 ||
      !Number.isInteger(w.days) || w.days < 0 || w.days > 7 ||
      !finite(w.distance) || w.distance < 0)) return {state:"unavailable",reason:"invalid_history_values"};
  if (new Set(weeks.map(w => w.age)).size !== 8) return {state:"unavailable",reason:"duplicate_week_bucket"};
  const history = payload.history;
  const sports = history?.state === 'available' && history.recorded_sports && typeof history.recorded_sports === 'object'
    ? Object.entries(history.recorded_sports).filter(([sport, values]) =>
        /^[a-z_]{1,48}$/.test(sport) && Number.isInteger(values?.sessions) && values.sessions >= 0 &&
        finite(values?.minutes) && values.minutes >= 0)
      .map(([sport, values]) => ({sport, sessions:values.sessions, minutes:values.minutes}))
      .sort((a,b)=>b.minutes-a.minutes || a.sport.localeCompare(b.sport)).slice(0,12) : [];
  const codes = Array.isArray(gate.warning_codes) ?
    gate.warning_codes.filter(x => typeof x === "string") : [];
  const volume = gate.running_volume === "descriptive_recorded_minutes" &&
    finite(observed.recorded_volume_change_percent) &&
    Math.abs(observed.recorded_volume_change_percent) <= 10000
      ? observed.recorded_volume_change_percent : null;
  const conflict = codes.includes("duplicate_recording_identity");
  const unknownSource = codes.includes("incomplete_recording_identity");
  const incomplete = codes.includes("partial_recording_history") ||
    observed.continuity?.history_complete !== true;
  const context = observed.interruption_context;
  return {
    state:"available",
    weeks:weeks.sort((a,b)=>b.age-a.age),
    multisportTimeline: parseMultisportTimeline(payload.multisport_training_timeline),
    loadBreakdown:parseLoadBreakdown(payload.history),
    sportComparisons:parseSportComparisons(payload, audit),
    sports,
    sportWindowDays:28,
    maxMinutes:Math.max(1,...weeks.map(w=>w.minutes)),
    volumeChange:volume,
    sourceQuality: conflict ? "conflict" : unknownSource ? "incomplete" : "metadata_only",
    historyIncomplete:incomplete,
    recoveryUnavailable: payload.data_sources?.recovery === 'unavailable',
    coachingUnavailable: payload.data_sources?.coaching === 'unavailable',
    context:context === "possible_interruption_context" ? "restriction_mentioned" :
      context === "no_recent_restriction_mention" ? "not_confirmed" : "unknown",
    streamCount: Number.isInteger(audit.counts?.hr_stream_coverage_reported) ?
      audit.counts.hr_stream_coverage_reported : null,
    summaryCount: Number.isInteger(audit.counts?.summary_estimated) ?
      audit.counts.summary_estimated : null,
    notes:[
      "These are recorded running minutes, not a measure of fitness.",
      "Missing sessions may reflect import gaps, injury, intentional rest or other factors.",
      "Recording-source metadata does not verify complete durable original files.",
    ],
  };
}