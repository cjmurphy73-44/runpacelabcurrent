import { base44 } from "@/api/base44Client";
import { trackWorkoutIngestion } from "@/lib/workoutIngestionAnalytics";

export async function saveManualWorkout(input) {
  const { data } = await base44.functions.invoke("logManualWorkout", input);
  if (!data?.success || !data.workout_session?.id) {
    throw new Error(data?.error || "The workout save could not be confirmed. Check history before retrying.");
  }
  trackWorkoutIngestion("manual", 1);
  return data;
}
