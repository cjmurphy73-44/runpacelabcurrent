import { buildCombinedAthleteUnderstanding } from './athleteUnderstanding.ts';

// A strictly observational coaching context. No private health journal,
// menstrual data, coach notes, or inferred health diagnoses are read here.
export function buildCoachingEvidence(workouts: unknown, recovery: unknown, referenceDate: string) {
  if (!Array.isArray(workouts)) return { state: 'unavailable' as const, reason: 'invalid_history' };
  // Use the same observations as Home and AI Deep Dive. Project only derived
  // context into coaching, without notes, journal rows or raw sensor values.
  const unified = buildCombinedAthleteUnderstanding(workouts, recovery, referenceDate);
  if (unified.state !== 'observational_only' || !('recovery' in unified.history))
    return { state: 'unavailable' as const, reason: 'unverified_unified_evidence' };
  const report = unified.history;
  const sportEvidence = Object.fromEntries(['running','cycling','swimming'].map(sport=>{
    const item = unified.matched_efforts[sport];
    return [sport,item?.state === 'descriptive_only'
      ? {state:'descriptive_only',metric:item.metric,
          change: sport==='swimming'?item.recorded_pace_change_percent:item.relative_change_percent,
          fitness_change:'not_established'}
      : {state:item?.state || 'unavailable'}];
  }));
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
    matched_sport_observations: sportEvidence,
    workout_provenance_state: unified.workout_provenance?.state || 'unavailable',
    // Recording-source counts describe saved metadata, not successful archive
    // readback. They let every coach surface the same caution as Workout Detail
    // without exposing raw streams or identifying provider activity IDs.
    recording_evidence: unified.workout_provenance?.state === 'source_metadata_audit_only'
      ? { state:'metadata_only',
          reported_hr_stream_sessions:unified.workout_provenance.counts.hr_stream_coverage_reported,
          estimated_summary_sessions:unified.workout_provenance.counts.summary_estimated,
          unknown_load_sessions:unified.workout_provenance.counts.unknown_load_method,
          conflicting_recording_identities:unified.workout_provenance.counts.collisions,
          original_archive_readback:'not_verified' }
      : {state:'unavailable'},
    training_patterns: unified.training_patterns,
    recovery_patterns: unified.recovery_patterns?.state === 'observational_only'
      ? {state: 'observational_only', channels: Object.fromEntries(Object.entries(unified.recovery_patterns.channels ?? {}).map(([field, item]: [string, any]) => [field, {state:item.state, direction:item.direction, recent_days:item.recent_days, baseline_days:item.baseline_days}]))}
      : {state: 'unavailable'},
    confidence: report.confidence,
    limits: [
      'A missing workout is not verified rest.',
      'Recovery comparisons are descriptive, not diagnostic or a clearance to train.',
      'Do not claim a personal baseline where fewer than seven earlier days are available.',
      'Do not infer adaptation or injury risk from modelled training load.',
      'Private health journal content is not available to coaching.',
      'Stream and original-file metadata are not proof of complete recording retention; archive readback has not been verified in this coaching context.',
      'Power-only telemetry does not substantiate heart-rate zones or heart-rate recovery conclusions.',
    ],
  };
}
