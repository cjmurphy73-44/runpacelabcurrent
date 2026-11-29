// Observational recovery evidence for Today, not a diagnosis or prescription.
// Never infer rest, clearance, injury status or session modifications from HRV.
const DAY = 86400000;
const dateMs = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.slice(0, 10))) return null;
  const date = value.slice(0, 10);
  const ms = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date ? ms : null;
};
const source = row => {
  const candidate = row?.hrv_source ?? row?.recovery_source ?? row?.source_provider ?? row?.source;
  return typeof candidate === "string" && /^[a-z0-9_ -]{2,40}$/i.test(candidate)
    ? candidate.trim().toLowerCase() : null;
};
export function observeTodayHrv(rows, today) {
  const now = dateMs(today);
  if (now === null || !Array.isArray(rows)) return { state: "unavailable", reason: "invalid_source" };
  const candidates = rows.map(row => {
    const date = dateMs(row?.date);
    const value = row?.hrv_ms;
    const age = date === null ? null : (now - date) / DAY;
    return { date: row?.date?.slice(0, 10), age, value, source: source(row) };
  }).filter(row => Number.isInteger(row.age) && row.age >= 0 && row.age < 15 &&
    typeof row.value === "number" && Number.isFinite(row.value) &&
    row.value > 0 && row.value <= 300 && row.source);
  const recent = candidates.filter(row => row.age <= 1).sort((a,b)=>a.age-b.age)[0];
  if (!recent) return { state: "unavailable", reason: "no_current_comparable_reading" };
  const sameSource = candidates.filter(row => row.source === recent.source);
  const unique = new Map();
  for (const row of sameSource) {
    if (unique.has(row.date)) return { state: "unavailable", reason: "duplicate_calendar_day" };
    unique.set(row.date, row);
  }
  const baseline = [...unique.values()].filter(row => row.age >= 3 && row.age <= 14);
  if (baseline.length < 4) return { state: "unavailable", reason: "insufficient_same_source_baseline" };
  const avg = baseline.reduce((total,row)=>total+row.value,0)/baseline.length;
  const pct = (recent.value / avg - 1) * 100;
  // Display only a descriptive comparison, not a 'recovery alert' threshold.
  return {
    state: "descriptive_only",
    observedOn: recent.date,
    source: recent.source,
    hrvMs: Math.round(recent.value),
    baselineDays: baseline.length,
    percentVsRecordedBaseline: Math.round(pct),
    message: "An HRV comparison cannot establish fatigue, injury recovery or whether to train.",
  };
}
