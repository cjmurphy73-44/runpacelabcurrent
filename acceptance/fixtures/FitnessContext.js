import { dateKey } from "../dateKey.js";

export function useFitness() {
  return { dailyMetrics: [{ date: dateKey(0), readiness_score: 72 }] };
}
