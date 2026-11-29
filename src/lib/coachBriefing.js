// Read-only coach update evidence. Stored load scores are model estimates,
// never proof of physiological fitness, injury recovery or a training prescription.
const DAY = 86400000;
const finite = (x) => typeof x === "number" && Number.isFinite(x);
const day = (value) => {
  if (typeof value !== "string") return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(value);
  if (!m) return null;
  const ms = Date.parse(m[1] + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === m[1] ? ms : null;
};
const fmtMin = (n) => {
  const x = Math.round(n);
  return x >= 60 ? `${Math.floor(x / 60)}h ${x % 60}m` : `${x}m`;
};
const minutes = (s) => finite(s.duration_seconds) && s.duration_seconds >= 0
  ? s.duration_seconds / 60
  : finite(s.duration_minutes) && s.duration_minutes >= 0 ? s.duration_minutes : null;
const average = (rows, field) => {
  const values = rows.map(m => m[field]).filter(n => finite(n) && n > 0);
  return values.length >= 3
    ? values.reduce((sum, n) => sum + n, 0) / values.length : null;
};
const dateLabel = (ms) => new Date(ms).toLocaleDateString(undefined, {
  month: "short", day: "numeric", timeZone: "UTC",
});
export function computeCoachBriefing(workoutSessions, dailyMetrics, options = {}) {
  const now = options.now ?? new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return [];
  // Calendar dates, not elapsed 24-hour periods: a session logged tonight is
  // not excluded after midnight and timezone timestamps are not mixed with dates.
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const age = (date) => { const d = day(date); return d === null ? Infinity : Math.round((today - d) / DAY); };
  const all = Array.isArray(workoutSessions) ? workoutSessions : [];
  const daily = Array.isArray(dailyMetrics) ? dailyMetrics : [];
  const limit = options.historyLimit ?? Infinity;
  const truncated = Number.isFinite(limit) && limit > 0 && all.length >= limit;
  const sessions = all.filter(s => s && Number.isFinite(age(s.date)) && age(s.date) >= 0 && minutes(s) !== null)
    .sort((a, b) => day(b.date) - day(a.date));
  const output = [];
  const last = sessions[0];
  if (last) {
    const parts = [String(last.sport || "Workout").replace(/_/g, " ")];
    if (finite(last.distance_km) && last.distance_km > 0 && last.distance_km < 500)
      parts.push(`${last.distance_km.toFixed(1)} km`);
    parts.push(fmtMin(minutes(last)));
    const reported = [];
    if (finite(last.avg_hr) && last.avg_hr > 0 && last.avg_hr <= 250)
      reported.push(`reported HR ${Math.round(last.avg_hr)} bpm`);
    if (finite(last.session_trimp) && last.session_trimp > 0)
      reported.push(`modelled TRIMP ${Math.round(last.session_trimp)}`);
    output.push({tone:"neutral",title:`Last recorded session, ${dateLabel(day(last.date))}`,
      text:`${parts.join(" · ")}${reported.length ? ` (${reported.join(", ")})` : ""}. Stored workout values; recovery and injury status are not established.`});
  }
  const recent = sessions.filter(s => age(s.date) < 7);
  const previous = sessions.filter(s => age(s.date) >= 7 && age(s.date) < 14);
  const sum = rows => rows.reduce((total, s) => total + minutes(s), 0);
  if (recent.length || previous.length) {
    if (truncated) {
      output.push({tone:"neutral",title:"Recorded training coverage",
        text:"The loaded workout list reached its limit. Two-week totals may be incomplete; no volume trend is inferred."});
    } else if (recent.length && previous.length) {
      output.push({tone:"neutral",title:"Recorded training duration",
        text:`${fmtMin(sum(recent))} recorded in the latest 7 calendar days versus ${fmtMin(sum(previous))} in the previous 7. This describes saved sessions only; the reason for changes, including intentional recovery or injury, is unknown.`});
    } else {
      output.push({tone:"neutral",title:"Recorded training coverage",
        text:"Not enough recorded sessions in both seven-day windows for a meaningful comparison. Missing records are not confirmed rest days."});
    }
  }
  const metrics = daily.filter(m => m && age(m.date) >= 0 && age(m.date) < 15)
    .sort((a,b) => day(b.date) - day(a.date));
  const fresh = metrics.find(m => age(m.date) <= 2);
  if (fresh && finite(fresh.calculated_ctl) && fresh.calculated_ctl >= 0 &&
      finite(fresh.calculated_atl) && fresh.calculated_atl >= 0 &&
      finite(fresh.calculated_tsb)) {
    const baseline = metrics.find(m => age(m.date) >= 6 && age(m.date) <= 8 &&
      finite(m.calculated_ctl) && m.calculated_ctl >= 0);
    const delta = baseline ? ` Versus the recorded value around seven days earlier, modelled CTL changed by ${(fresh.calculated_ctl - baseline.calculated_ctl).toFixed(1)} points.` : "";
    output.push({tone:"neutral",title:"Modelled training load",
      text:`CTL ${fresh.calculated_ctl.toFixed(1)}, ATL ${fresh.calculated_atl.toFixed(1)}, TSB ${fresh.calculated_tsb.toFixed(1)} (as of ${dateLabel(day(fresh.date))}). These are load-model outputs, not direct fitness, freshness, or clearance measurements.${delta}`});
  }
  const recentMetrics = metrics.filter(m => age(m.date) < 7);
  const priorMetrics = metrics.filter(m => age(m.date) >= 7 && age(m.date) < 14);
  for (const [key, title, unit] of [["hrv","Recorded HRV","ms"],["sleep_score","Recorded sleep score",""],["resting_hr","Recorded resting HR","bpm"]]) {
    const a = average(recentMetrics,key), b = average(priorMetrics,key);
    if (a !== null && b !== null) {
      output.push({tone:"neutral",title,
        text:`Average of available readings: ${a.toFixed(1)}${unit} over the latest 7 days versus ${b.toFixed(1)}${unit} previously. Context, devices and injury status may affect interpretation; this alone cannot establish recovery.`});
    }
  }
  if (recent.length && !truncated) {
    output.push({tone:"neutral",title:"Sessions recorded",
      text:`${recent.length} saved session${recent.length === 1 ? "" : "s"} in the past 7 calendar days. This is not a judgement about consistency or a training target.`});
  }
  return output;
}
