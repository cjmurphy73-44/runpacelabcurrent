// Interpret one bulk-ingest response without confusing partially saved sessions
// with a complete failure or duplicate skips with unsuccessful writes.
export function summarizeBulkIngestResponse(data) {
  const hasConfirmedCount = Number.isSafeInteger(data?.created_count) && data.created_count >= 0;
  const created = hasConfirmedCount ? data.created_count : 0;
  const duplicates = Math.max(0, Number(data?.duplicate_count) || 0);
  const errors = Array.isArray(data?.errors) ? data.errors : [];
  const failures = errors.filter((row) => !/^Skipped duplicate workout/.test(row?.error || ""));
  if (!hasConfirmedCount && data?.success !== false) {
    failures.push({ file_name: "Batch", error: "Import could not be confirmed. Check Workouts before retrying." });
  } else if (data?.success === false && failures.length === 0 && errors.length === 0) {
    failures.push({ file_name: "Batch", error: data?.error || "Batch failed — verify saved workouts before retrying." });
  }
  const workoutId = created === 1 && typeof data?.workout_session_id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(data.workout_session_id)
    ? data.workout_session_id : null;
  const seen = new Set();
  const savedWorkouts = (Array.isArray(data?.saved_workouts) ? data.saved_workouts : [])
    .slice(0, Math.min(created, 20))
    .filter(row => typeof row?.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(row.id) &&
      !seen.has(row.id) && seen.add(row.id))
    .map(row => ({
      id: row.id,
      sport: typeof row.sport === "string" && /^[a-z_]{1,32}$/.test(row.sport) ? row.sport : null,
      date: typeof row.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : null,
      summaryOnly: row.summary_only === true,
    }));
  return { created, duplicates, failures, ...(savedWorkouts.length ? { savedWorkouts } : {}), ...(workoutId ? { workoutId } : {}) };
}
