// Deterministic display policy shared by science and coaching consumers.
// No medical predictions, AI calls, writes or access to protected journal data.
export function scienceEvidenceGate(
  provenance: any, longitudinal: any, running: any,
) {
  if (provenance?.state!=='source_metadata_audit_only' ||
      longitudinal?.state!=='observational_only' ||
      running?.state!=='observational_only') {
    return { state:'unavailable' as const, reason:'incomplete_science_sources' };
  }
  const counts=provenance.counts || {};
  const collisions=counts.collisions > 0;
  const unknown=counts.unknown_origin > 0 || counts.invalid_identity > 0;
  const suspicious=counts.suspicious_coverage > 0;
  const interruption=longitudinal.interruption_context!=='no_recent_restriction_mention';
  const volumeTrusted = !collisions && !suspicious &&
    longitudinal.recorded_volume_change_percent!==null &&
    Number.isFinite(longitudinal.recorded_volume_change_percent);
  const matched=longitudinal.matched_effort;
  const matchedShowable=matched?.state==='descriptive_only' &&
    !collisions && !suspicious;
  const warnings:string[]=[];
  if(collisions) warnings.push('duplicate_recording_identity');
  if(unknown) warnings.push('incomplete_recording_identity');
  if(suspicious) warnings.push('inconsistent_hr_stream_provenance');
  if(interruption) warnings.push('training_interruption_cause_unverified');
  if(longitudinal.continuity?.history_complete!==true) warnings.push('partial_recording_history');
  if(!volumeTrusted) warnings.push('recorded_volume_trend_not_verified');
  if(!matchedShowable) warnings.push('matched_effort_not_comparable');
  return {
    state:'evidence_bound' as const,
    running_volume:volumeTrusted ? 'descriptive_recorded_minutes' : 'withheld',
    matched_pace_hr:matchedShowable ? 'descriptive_only' : 'withheld',
    physiology_change:'not_established',
    injury_clearance:'not_established',
    durable_full_recording:'not_verified',
    automatic_plan_adjustment:'not_authorized',
    warning_codes:warnings,
    // No raw health, provider identity or personal notes.
  };
}
