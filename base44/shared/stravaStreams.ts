// base44/shared/stravaStreams.ts
// Strava keeps a per-activity time series behind /streams. Pulling it at ingest is what
// turns an activity from an average-HR estimate into a measured session: the load is then
// integrated sample by sample and the zone split comes from the athlete's own heart-rate
// curve instead of a single average. Shared by the historical sync and the webhook ingest
// so both label provenance identically.

import { summarizeStream } from './workoutParsers.ts';
import { resolveTimeInZone } from './hrZones.ts';
import { resolveSessionLoad } from './loadModel.ts';
import { inlineWorkoutStream } from './streamValidity.ts';

export const STRAVA_STREAM_KEYS = 'time,heartrate,velocity_smooth,distance,altitude,cadence,watts';

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Strava returns { time: { data: [...] }, heartrate: { data: [...] }, ... } when
// key_by_type=true. Channels the athlete did not record are simply absent.
export function stravaStreamFromPayload(payload: any): any[] | null {
  const series = (key: string): number[] | null => {
    const data = payload?.[key]?.data;
    return Array.isArray(data) ? data : null;
  };
  const time = series('time');
  if (!time || time.length < 2) return null;
  const hr = series('heartrate');
  const speed = series('velocity_smooth');
  const distance = series('distance');
  const altitude = series('altitude');
  const cadence = series('cadence');
  const watts = series('watts');
  const stream = time
    .map((t, i) => ({
      time: Number(t),
      heart_rate: num(hr?.[i]),
      speed: num(speed?.[i]),
      distance: num(distance?.[i]),
      altitude: num(altitude?.[i]),
      cadence: num(cadence?.[i]),
      power: num(watts?.[i]),
    }))
    .filter((p) => Number.isFinite(p.time));
  return stream.length >= 2 ? stream : null;
}

export async function fetchStravaStream(activityId: string | number, accessToken: string): Promise<any[] | null> {
  if (!activityId || !accessToken) return null;
  try {
    const res = await fetch(
      `https://www.strava.com/api/v3/activities/${activityId}/streams?keys=${STRAVA_STREAM_KEYS}&key_by_type=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) return null;
    return stravaStreamFromPayload(await res.json());
  } catch {
    return null;
  }
}

// Everything a session needs from a recording, resolved once so a Strava activity is
// stored the same way whether it arrived through a sync or a push event.
export function stravaStreamTelemetry(
  stream: any[],
  { durationSeconds, avgHr, restHr, maxHr, sex }: {
    durationSeconds?: number;
    avgHr?: number | null;
    restHr?: number | null;
    maxHr?: number | null;
    sex?: string;
  },
) {
  const summary = summarizeStream(stream);
  const seconds = summary?.duration_seconds || Number(durationSeconds) || 0;
  const resolvedAvgHr = Number(avgHr) || summary?.avg_hr || null;
  const zones = resolveTimeInZone({ stream, durationSeconds: seconds, restHr, maxHr });
  const load = resolveSessionLoad({
    stream,
    durationSeconds: seconds,
    avgHr: resolvedAvgHr,
    restHr,
    maxHr,
    sex,
  });
  return {
    summary,
    duration_seconds: seconds,
    avg_hr: resolvedAvgHr,
    max_hr: Number(maxHr) || summary?.max_hr || null,
    zones,
    load,
    streams: inlineWorkoutStream(stream),
  };
}