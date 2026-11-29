import { evidenceAwareAthleteContext } from './athleteEvidence.ts';

// A strictly observational coaching context. No private health journal,
// menstrual data, coach notes, or inferred health diagnoses are read here.
export function buildCoachingEvidence(workouts: unknown, recovery: unknown, referenceDate: string) {
  const report = evidenceAwareAthleteContext(workouts, recovery, referenceDate);
  if (report.state !== 'available' || !('recovery' in report) || !('session_coverage' in report)) return { state: 'unavailable' as const, reason: 'invalid_history' };
  const fields = ['hrv', 'resting_hr', 'sleep_duration_hours'] as const;
  const observations = Object.fromEntries(fields.map(field => {
    const metric = report.recovery[field];
    return [field, metric?.state === 'descriptive_only'
      ? { state: 'descriptive_only', observed_on: metric.observed_on,
          direction: metric.direction, baseline_days: metric.samples }
      : { state: metric?.state || 'unavailable' }];
  }));
  return {
    state: 'observational_only' as const,
    reference_date: referenceDate,
    workout_coverage: report.session_coverage,
    recorded_sports: report.recorded_sports,
    recent_week: report.recent_week,
    previous_week: report.previous_week,
    recovery_observations: observations,
    confidence: report.confidence,
    limits: [
      'A missing workout is not verified rest.',
      'Recovery comparisons are descriptive, not diagnostic or a clearance to train.',
      'Do not claim a personal baseline where fewer than seven earlier days are available.',
      'Do not infer adaptation or injury risk from modelled training load.',
      'Private health journal content is not available to coaching.',
    ],
  };
}
