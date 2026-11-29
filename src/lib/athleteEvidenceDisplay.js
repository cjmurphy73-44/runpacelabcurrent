// Presentation contract for read-only, owner-scoped athlete evidence.
// Never interpret missing workouts as rest, or modelled load as measured fitness.
const finite = (value) => typeof value === "number" && Number.isFinite(value);
export function interpretAthleteEvidence(payload) {
  if (!payload || payload.state !== "observational_only" || payload.schema_version !== 5 ||
      payload.privacy?.journal_included !== false || payload.privacy?.coach_access_to_journal !== false) {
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
    sports,
    sportWindowDays:28,
    maxMinutes:Math.max(1,...weeks.map(w=>w.minutes)),
    volumeChange:volume,
    sourceQuality: conflict ? "conflict" : unknownSource ? "incomplete" : "metadata_only",
    historyIncomplete:incomplete,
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
