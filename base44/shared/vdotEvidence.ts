// VDOT is a race-performance model. WorkoutSession currently has no trusted,
// athlete-consented race/time-trial classification, so ordinary training runs
// must not overwrite the athlete's established estimate.
const DAY_MS = 86400000;
const MAX_EVIDENCE_AGE_DAYS = 180;

export function computeVdotFromSessions(sessions, athlete = {}, nowMs = Date.now()) {
  // Validate the date window for diagnostics, but do not promote an activity
  // into race-performance evidence without an explicit verified classification.
  const recentRunningActivities = (Array.isArray(sessions) ? sessions : []).filter((session) => {
    if (!session || !['running', 'trail_running'].includes(String(session.sport || '').toLowerCase())) return false;
    const timestamp = Date.parse(session.date || '');
    if (!Number.isFinite(timestamp)) return false;
    const ageDays = (nowMs - timestamp) / DAY_MS;
    return Number.isFinite(ageDays) && ageDays >= 0 && ageDays <= MAX_EVIDENCE_AGE_DAYS;
  });

  const storedVdot = Number(athlete?.vdot_estimate);
  const hasStoredVdot = Number.isFinite(storedVdot) && storedVdot > 0;
  return {
    vdot: null,
    source: hasStoredVdot ? 'Stored VDOT' : 'No verified race performance',
    source_session_id: null,
    source_date: null,
    source_sport: null,
    evidence_type: hasStoredVdot ? 'stored-estimate' : 'none',
    evidence_confidence: hasStoredVdot ? 'unknown' : 'none',
    evidence_note: hasStoredVdot
      ? 'Preserving the athlete profile estimate. Recent training activities are not race or time-trial evidence; no verified, athlete-consented performance classification is available.'
      : recentRunningActivities.length
        ? 'Recent running activities were found, but ordinary training runs cannot establish race-performance VDOT. No verified, athlete-consented performance classification is available.'
        : 'No verified race or time-trial performance evidence is available.',
  };
}
