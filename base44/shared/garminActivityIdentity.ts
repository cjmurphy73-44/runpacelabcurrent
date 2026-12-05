// Canonical Garmin activity identity shared between push notifications and
// historical backfill. Known distinct provider IDs always trump approximate
// duration/distance similarity. Legacy rows without IDs still use the
// conservative fallback until independently reconciled.
export function garminActivityId(activity: any): string | null {
  if (!activity || typeof activity !== 'object') return null;
  const raw = activity.activityId ?? activity.activity_id
    ?? activity.summaryId ?? activity.summary_id ?? null;
  if (raw == null) return null;
  const id = String(raw).trim();
  return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null;
}

export function isDuplicateGarminSession(existing: any, candidate: any) {
  if (!existing || !candidate || existing.date !== candidate.date) return false;
  if (existing.provider_activity_id && candidate.provider_activity_id) {
    return existing.source_provider === 'garmin' &&
      candidate.source_provider === 'garmin' &&
      existing.provider_activity_id === candidate.provider_activity_id;
  }
  return existing.sport === candidate.sport &&
    Math.abs((Number(existing.duration_minutes) || 0) - (Number(candidate.duration_minutes) || 0)) < 1 &&
    Math.abs((Number(existing.distance_km) || 0) - (Number(candidate.distance_km) || 0)) < 0.1;
}
