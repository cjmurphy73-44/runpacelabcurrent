// Athlete-private, deterministic journal observations. No cycle phase,
// ovulation, pregnancy, fertility or performance-effect inference.
// Never invoke AI or expose results to coaches, training plans or analytics.
const ms = (date: unknown) => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const value = Date.parse(date + 'T00:00:00.000Z');
  return Number.isFinite(value) && new Date(value).toISOString().slice(0,10) === date ? value : null;
};
const PERMITTED = new Set(['cramps','headache','fatigue','bloating','mood_change','breast_tenderness','sleep_disruption','other']);
const MEDIAN = (values: number[]) => {
  const s = [...values].sort((a,b)=>a-b);
  return s.length % 2 ? s[(s.length-1)/2] : (s[s.length/2-1]+s[s.length/2])/2;
};
export function privateJournalObservations(rows: unknown, today: string) {
  if (!Array.isArray(rows) || ms(today) === null) {
    return { state: 'unavailable', reason: 'invalid_or_incomplete_entries' };
  }
  const now = ms(today)!;
  const unique = new Map<string, any>();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || ms(row.date) === null ||
      ms(row.date)! > now || ms(row.date)! < now - 89*86400000 ||
      unique.has(row.date)) return { state: 'unavailable', reason: 'invalid_or_incomplete_entries' };
    unique.set(row.date, row);
  }
  const ordered = [...unique.values()].sort((a,b)=>a.date.localeCompare(b.date));
  const recent = ordered.filter(r=>ms(r.date)! >= now - 27*86400000);
  const counts: Record<string,number> = {};
  const severity: number[] = [];
  const energy: number[] = [];
  const starts = ordered.filter(row => row.period_started === true);
  const gaps = starts.slice(1).map((row, index) =>
    (ms(row.date)! - ms(starts[index].date)!) / 86_400_000,
  );
  let symptomCheckIns = 0;
  let loggedStartDays=0;
  for(const row of recent) {
    if (row.period_started === true) loggedStartDays++;
    if (Number.isInteger(row.symptom_severity) && row.symptom_severity>=0 && row.symptom_severity<=4) severity.push(row.symptom_severity);
    if (Number.isInteger(row.energy) && row.energy>=1 && row.energy<=5) energy.push(row.energy);
    if (Array.isArray(row.symptoms) && row.symptoms.every(symptom => PERMITTED.has(symptom))) {
      symptomCheckIns++;
      for (const symptom of new Set<string>(row.symptoms)) {
        counts[symptom] = (counts[symptom] || 0) + 1;
      }
    }
  }
  // Record counts, not a guessed cycle length: missing diary days are unknown.
  return {
    state: 'self_reported_observations_only',
    reference_day: today,
    recorded_days_last_28d: recent.length,
    unrecorded_days_last_28d: 28-recent.length,
    explicitly_recorded_period_starts_last_28d: loggedStartDays,
    symptoms_by_recorded_day: counts,
    symptom_check_in_days_last_28d: symptomCheckIns,
    severity_rated_days_last_28d: severity.length,
    energy_rated_days_last_28d: energy.length,
    logged_start_spacing_last_90d: {
      reported_starts: starts.length,
      gaps: gaps.length,
      median_days: gaps.length >= 2 ? MEDIAN(gaps) : null,
      shortest_days: gaps.length >= 2 ? Math.min(...gaps) : null,
      longest_days: gaps.length >= 2 ? Math.max(...gaps) : null,
    },
    symptom_severity_median_if_recorded: severity.length ? MEDIAN(severity) : null,
    energy_median_if_recorded: energy.length ? MEDIAN(energy) : null,
    provenance: 'athlete_private_diary_only',
    sharing: { coach:false, ai:false, athlete_state:false, analytics:false },
    limitations: [
      'These are voluntarily recorded observations, not clinical findings.',
      'A missing diary day is unobserved, not symptom-free.',
      'Do not infer cycle phase, ovulation, pregnancy, hormonal levels or cause of a performance change.',
      'No automatic training adjustment or advice is produced from diary entries.',
    ],
  };
}
