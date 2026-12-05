import moment from "moment";
export { STANDARD_DISTANCES, SWIM_DISTANCES, PEAK_DURATIONS, findDistancePBs, findPeakOutputs }
  from "../../base44/shared/personalBestCalculations.js";

export function formatDuration(minutes) {
  const totalSeconds = Math.round(minutes * 60);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function formatPace(minPerKm) {
  if (!minPerKm || !isFinite(minPerKm)) return "—";
  const totalSeconds=Math.round(minPerKm*60);
  const mins = Math.floor(totalSeconds/60);
  const secs = totalSeconds%60;
  return `${mins}:${secs.toString().padStart(2, "0")} /km`;
}

export function seasonFilter(session) {
  return moment(session.date).isSameOrAfter(moment().startOf("year"));
}
