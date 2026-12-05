// Verified recording gate for stream-dependent analyses. Summary-shaped exports
// are never counted as measured zone time, decoupling, or efficiency data.
// Keep these evidence requirements aligned with base44/shared/streamValidity.ts.
export function hasVerifiedStreams(session) {
  const stream = session?.streams;
  if (!Array.isArray(stream) || stream.length < 60) return false;

  const durationSeconds =
    Number(session?.duration_seconds) || (Number(session?.duration_minutes) || 0) * 60;
  let previous = -Infinity;
  let measured = 0;

  for (const point of stream) {
    const time = Number(point?.time);
    if (!Number.isFinite(time) || time < 0 || time <= previous) return false;
    previous = time;
    const hr = point?.heart_rate;
    const power = point?.power;
    if ((typeof hr === "number" && Number.isFinite(hr) && hr >= 30 && hr <= 250) ||
        (typeof power === "number" && Number.isFinite(power) && power >= 0 && power <= 2500)) {
      measured += 1;
    }
  }

  const span = Number(stream[stream.length - 1].time) - Number(stream[0].time);
  if (span < 60 || !Number.isFinite(span)) return false;
  // Legacy COROS and backfill writers kept only the first 3,600 samples on WorkoutSession.
  // A recording at the cap with materially less elapsed time is a partial stream.
  if (stream.length === 3600 && durationSeconds - span > 5) return false;
  // Reject sparse points spread across an activity. They are not a dense stream.
  if (span / (stream.length - 1) > 5) return false;
  if (durationSeconds > 0 && (span < durationSeconds * 0.6 || span > durationSeconds * 1.5 + 300)) return false;

  return measured >= stream.length * 0.5;
}

// Workouts without verified streams remain visible but cannot claim
// recording-derived physiology or zone measurements.
export function analyticsEligible(session) {
  return hasVerifiedStreams(session);
}
