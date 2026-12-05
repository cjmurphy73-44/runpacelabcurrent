import { base44 } from "@/api/base44Client";

export function trackWorkoutIngestion(source, savedCount) {
  if (!Number.isSafeInteger(savedCount) || savedCount < 1) return;
  try {
    base44.analytics.track({
      eventName: "workout_ingested",
      properties: { source, saved_count: savedCount },
    });
  } catch {
    // Analytics should never turn a saved workout into a failed import.
  }
}
