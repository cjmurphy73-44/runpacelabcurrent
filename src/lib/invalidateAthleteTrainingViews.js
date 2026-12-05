// Shared browser-side communication contract. Every confirmed workout import
// invalidates the same owner-scoped views; no client-side synthetic science.
export async function invalidateAthleteTrainingViews(queryClient) {
 if(!queryClient?.invalidateQueries)return;
 const prefixes=[
  ['athlete-understanding-readonly-v5'],
  ['workout-history'],
  ['workouts'],
  ['daily-metrics'],
  // These are the actual FitnessContext query keys (camelCase).
  ['dailyMetrics'],
  ['workoutSessions'],
  ['weekly-volume-v2'],
  ['active-schedule'],
  ['personal-record-history-v2'],
  ['analytics-evidence-v5'],
  ['workout-comparable-history-v1'],
 ];
 // Stale, manually requested AI briefings must not be presented as current
 // after an athlete's workouts or recovery have changed; do not regenerate
 // and consume an AI allowance automatically.
 queryClient.removeQueries?.({queryKey:['coach-briefing-v2']});
 await Promise.allSettled(prefixes.map(queryKey=>queryClient.invalidateQueries({queryKey})));
}
