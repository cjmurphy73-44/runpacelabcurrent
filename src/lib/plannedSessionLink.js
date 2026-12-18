import { compareCompletedPrescription } from "./sessionPrescriptionPresentation";

// Plan linking is deliberately conservative. A recorded prescription reference
// is trusted after the athlete/session checks in compareCompletedPrescription.
// Without one, a session on the same date is only ever offered as context: the
// same sport, exactly one candidate, not already completed by another workout.
// Date alone never links a workout to a prescription.
const day = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + "T00:00:00Z")) &&
  new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;

export function resolvePlannedSessionLink({ workout, recordedSession = null, candidates } = {}) {
  if (!workout || typeof workout !== "object" || !workout.id || !workout.athlete_id) {
    return { state: "no_link", reason: "invalid_workout" };
  }

  const execution = recordedSession ? compareCompletedPrescription(recordedSession, workout) : null;
  if (execution) return { state: "linked", source: "recorded", session: recordedSession, execution };

  if (!day(workout.date)) return { state: "no_link", reason: "missing_date" };
  if (candidates === undefined) return { state: "pending" };
  if (!Array.isArray(candidates)) return { state: "unavailable", reason: "candidates_unavailable" };

  const rows = candidates.filter((row) => row && typeof row.id === "string" && row.id && row.date === workout.date);
  if (!rows.length) return { state: "no_link", reason: "none_on_date" };

  const owned = rows.filter((row) => row.athlete_id === workout.athlete_id);
  if (!owned.length) return { state: "no_link", reason: "none_on_date" };

  const free = owned.filter((row) => !row.completed_workout_id || row.completed_workout_id === workout.id);
  if (!free.length) return { state: "no_link", reason: "already_completed" };

  const sameSport = free.filter((row) => row.sport && row.sport === workout.sport);
  if (!sameSport.length) return { state: "no_link", reason: "sport_mismatch" };
  if (sameSport.length > 1) return { state: "no_link", reason: "ambiguous_multiple" };

  return { state: "unlinked_candidate", reason: "unique_date_sport", session: sameSport[0] };
}

// Reads planned sessions for the workout's own date, scoped to its athlete.
export async function loadPlanDateCandidates(entity, workout) {
  if (!entity?.filter || !workout?.id || !workout?.athlete_id || !day(workout.date)) return null;
  try {
    const raw = await entity.filter(
      { athlete_id: workout.athlete_id, date: workout.date }, "-created_date", 20,
    );
    const rows = Array.isArray(raw) ? raw : raw?.data;
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}