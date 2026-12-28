// Deterministic eligibility and provenance for activity-derived VDOT evidence.
// WorkoutSession currently has no race/time-trial/verification classification, so
// an imported run must never be described as a confirmed race performance.
import { calculateVDOT } from './vdot.ts';

const DAY_MS = 86400000;
const MAX_EVIDENCE_AGE_DAYS = 180;

export function computeVdotFromSessions(sessions, athlete = {}, nowMs = Date.now()) {
  let bestVdot = null;
  let sourceSession = null;

  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || !['running', 'trail_running'].includes(String(session.sport || '').toLowerCase())) continue;

    const timestamp = Date.parse(session.date || '');
    if (!Number.isFinite(timestamp)) continue;
    const ageDays = (nowMs - timestamp) / DAY_MS;
    if (!Number.isFinite(ageDays) || ageDays < 0 || ageDays > MAX_EVIDENCE_AGE_DAYS) continue;

    const durationSeconds = session.duration_seconds ?? (session.duration_minutes != null ? Number(session.duration_minutes) * 60 : NaN);
    const distanceMeters = session.distance_km != null ? Number(session.distance_km) * 1000 : NaN;
    if (!Number.isFinite(durationSeconds) || !Number.isFinite(distanceMeters)) continue;
    if (durationSeconds < 180 || distanceMeters < 1200) continue;

    try {
      const candidate = calculateVDOT(durationSeconds, distanceMeters);
      if (!Number.isFinite(candidate) || candidate <= 0) continue;
      if (bestVdot == null || candidate > bestVdot) {
        bestVdot = candidate;
        sourceSession = session;
      }
    } catch {
      // Invalid or mathematically unsupported activity; it is not evidence.
    }
  }

  if (bestVdot != null) {
    return {
      vdot: bestVdot,
      source: `From recorded run on ${sourceSession.date}`,
      source_session_id: sourceSession.id ?? null,
      source_date: sourceSession.date,
      source_sport: sourceSession.sport,
      evidence_type: 'activity-derived',
      evidence_confidence: 'limited',
      evidence_note: 'Calculated from a recent running activity. Race or time-trial status is not recorded, so this is not verified race-performance evidence.',
    };
  }

  const storedVdot = Number(athlete?.vdot_estimate);
  const hasStoredVdot = Number.isFinite(storedVdot) && storedVdot > 0;
  return {
    vdot: null,
    source: hasStoredVdot ? 'Stored VDOT' : 'No qualifying run yet',
    source_session_id: null,
    source_date: null,
    source_sport: null,
    evidence_type: hasStoredVdot ? 'stored-estimate' : 'none',
    evidence_confidence: hasStoredVdot ? 'unknown' : 'none',
    evidence_note: hasStoredVdot ? 'Using the athlete profile estimate; original evidence provenance is unavailable here.' : 'No eligible recent running activity was found.',
  };
}
