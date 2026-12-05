export const STANDARD_DISTANCES = [
  { key: "800m", label: "800m", km: 0.8 },
  { key: "1k", label: "1K", km: 1 },
  { key: "1mile", label: "1 Mile", km: 1.60934 },
  { key: "5k", label: "5K", km: 5, minKm: 4.9, maxKm: 5.25 },
  { key: "10k", label: "10K", km: 10, minKm: 9.8, maxKm: 10.3 },
  { key: "15k", label: "15K", km: 15 },
  { key: "half", label: "Half Marathon", km: 21.0975, minKm: 20.7, maxKm: 21.6 },
  { key: "full", label: "Marathon", km: 42.195, minKm: 41.5, maxKm: 43.2 },
  { key: "50k", label: "50K", km: 50 },
  { key: "100k", label: "100K", km: 100 },
  { key: "100mi", label: "100 Mile", km: 160.934 },
];

export const SWIM_DISTANCES = [50, 100, 200, 400, 800, 1500, 1900, 3800].map(metres => ({
  key: `swim-${metres}`, label: `${metres.toLocaleString('en-US')} m`, km: metres / 1000,
}));

export const PEAK_DURATIONS = [
  { key: "1min", label: "Peak 1 min", sec: 60 },
  { key: "5min", label: "Peak 5 min", sec: 300 },
  { key: "20min", label: "Peak 20 min", sec: 1200 },
  { key: "60min", label: "Peak 60 min", sec: 3600 },
];

// Whole-session race-distance matching is descriptive, not certification.
// A broad tolerance can create fabricated 5K / marathon PBs from long workouts.
const DISTANCE_TOLERANCE = 0.01;
function isValidForStandard(distance, standard) {
  return typeof distance === "number" && Number.isFinite(distance) && distance > 0 &&
    Math.abs(distance - standard.km) / standard.km <= DISTANCE_TOLERANCE;
}
function validDurationSeconds(s) {
  const seconds = typeof s?.duration_seconds === "number" && Number.isFinite(s.duration_seconds) &&
    s.duration_seconds > 0 ? s.duration_seconds :
    typeof s?.duration_minutes === "number" && Number.isFinite(s.duration_minutes) &&
      s.duration_minutes > 0 ? s.duration_minutes * 60 : null;
  return seconds !== null && seconds >= 20 && seconds <= 7*86400 ? seconds : null;
}
// Only actual time-indexed, cumulative distance samples can establish a split.
// A stream array position is never assumed to equal elapsed seconds. Reject
// sparse, regressing, truncated, or unbounded recordings rather than fabricating
// a peak from speed integration or monotonic GPS-clamping.
function buildDistanceTrack(stream, durationSeconds, sport) {
  if (!Array.isArray(stream) || stream.length < 20 || !durationSeconds) return null;
  let previousTime=-1, previousDistance=-1;
  const track=[];
  for(const point of stream){
    const t=point?.time,d=point?.distance;
    if(typeof t!=="number"||!Number.isFinite(t)||t<0||
       typeof d!=="number"||!Number.isFinite(d)||d<0||
       t<=previousTime||d<previousDistance||
       (previousTime>=0&&t-previousTime>5)||t>durationSeconds+5||
       (previousTime>=0&& (d-previousDistance)/(t-previousTime)>
        (sport==="running"?12:35)))
      return null;
    track.push({t,d});previousTime=t;previousDistance=d;
  }
  if(track[0].t>5||durationSeconds-track.at(-1).t>5 ||
     track.at(-1).d-track[0].d<=0)return null;
  return track;
}

// Sliding two-pointer: fastest contiguous segment covering exactly `targetMeters`.
// Returns elapsed seconds (with sub-second interpolation at the crossing), or null.
function fastestDistanceSplit(track, targetMeters) {
  if (!track || track.length < 2) return null;
  let best = null;
  let j = 0;
  for (let i = 0; i < track.length; i++) {
    if (j < i + 1) j = i + 1;
    while (j < track.length && track[j].d - track[i].d < targetMeters) j++;
    if (j >= track.length) break; // no point advancing i further (distance only grows)
    if (track[j].d - track[i].d < targetMeters) continue;
    // interpolate the exact crossing time between j-1 and j
    const prev = track[j - 1];
    const span = track[j].d - prev.d;
    let crossT;
    if (span > 0) {
      const need = targetMeters - (prev.d - track[i].d);
      const frac = Math.max(0, Math.min(1, need / span));
      crossT = prev.t + frac * (track[j].t - prev.t);
    } else {
      crossT = track[j].t;
    }
    const elapsed = crossT - track[i].t;
    if (elapsed > 0 && (best === null || elapsed < best)) best = elapsed;
  }
  return best;
}

// Finds the fastest recorded effort for each standard race distance by scanning the
// telemetry splits of EVERY qualifying session (true sub-split extraction), not just
// whole-session matches. Falls back to whole-session time only when a session has no
// usable stream and its total distance closely matches the standard distance.
export function findDistancePBs(sessions, sport = "running", filterFn = null) {
  const activities=(Array.isArray(sessions)?sessions:[]).filter(s=>
    s?.sport===sport&&validDurationSeconds(s)!==null&&
    (!filterFn||filterFn(s)));
  const result={};
  const tracks = new Map(activities.map(session =>
    [session, buildDistanceTrack(session.streams, validDurationSeconds(session), sport)],
  ));
  for(const standard of sport === "swimming" ? SWIM_DISTANCES : STANDARD_DISTANCES){
    const targetMeters=standard.km*1000;
    let best=null;
    for(const session of activities){
      const duration=validDurationSeconds(session);
      const track=tracks.get(session);
      const segment=track?fastestDistanceSplit(track,targetMeters):null;
      // A valid recording that doesn't cover this distance does not turn an
      // unrelated total into a synthetic best split.
      const fromSplit=segment!==null;
      const seconds=fromSplit?segment:
        !track&&isValidForStandard(session.distance_km,standard)?duration:null;
      if(seconds===null||!Number.isFinite(seconds)||seconds<=0)continue;
      const pace=seconds/60/standard.km;
      if(sport==="running"&&(pace<2||pace>30))continue;
      if(sport==="swimming"&&(seconds/targetMeters < 0.32 || seconds/targetMeters > 8))continue;
      if(best===null||seconds<best.timeMinutes*60){
        best={session,timeMinutes:seconds/60,paceMinPerKm:pace,fromSplit,
          source:fromSplit?"timestamped_recording":"whole_session_summary",
          verifiedOriginal:fromSplit && session.recordingEvidence === "original_digest_verified"};
      }
    }
    result[standard.key]=best;
  }
  return result;
}

// Best sustained average of `key` (power/speed) over a window >= durationSec, using the raw telemetry stream.
function bestAverageOverWindow(stream, durationSec, key) {
  if (!Array.isArray(stream) || stream.length<20 || !Number.isFinite(durationSec) || durationSec<20) return null;
  const points=[];
  for(const p of stream){
    const t=p?.time,v=p?.[key];
    if(typeof t!=="number"||!Number.isFinite(t)||t<0 ||
       typeof v!=="number"||!Number.isFinite(v)||v<0 ||
       (key==="speed"&&v>20)||(key==="power"&&v>3000)) return null;
    if(points.length){
      const gap=t-points.at(-1).t;
      if(gap<=0||gap>5)return null;
    }
    points.push({t,v});
  }
  if(points.at(-1).t-points[0].t<durationSec)return null;
  // Trapezoidal integral, evaluated at exact end times. No padded averages.
  const integral=[0];
  for(let i=1;i<points.length;i++){
    integral.push(integral[i-1]+(points[i].t-points[i-1].t)*
      (points[i].v+points[i-1].v)/2);
  }
  let end=1,best=null;
  for(let start=0;start<points.length;start++){
    const target=points[start].t+durationSec;
    if(target>points.at(-1).t)break;
    end=Math.max(end,start+1);
    while(end<points.length&&points[end].t<target)end++;
    if(end>=points.length)break;
    const prior=points[end-1],after=points[end];
    const partial=target-prior.t;
    const interpolated=prior.v+(after.v-prior.v)*partial/(after.t-prior.t);
    const area=integral[end-1]+partial*(prior.v+interpolated)/2-integral[start];
    const average=area/durationSec;
    if(Number.isFinite(average)&&(best===null||average>best))best=average;
  }
  return best;
}

// Scans all sessions with stored streams for peak sustained power (any sport) and pace (running) over
// standard durations (1/5/20/60 min), pulled directly from raw telemetry, not just whole-session averages.
export function findPeakOutputs(sessions) {
  const power = {};
  const rawPower = {};
  const pace = {};
  for (const bucket of PEAK_DURATIONS) {
    power[bucket.key] = null;
    pace[bucket.key] = null;
  }

  for (const s of sessions) {
    if (!Array.isArray(s?.streams) || s.streams.length < 20) continue;
    for (const bucket of PEAK_DURATIONS) {
      const avgPower = s.sport === "cycling" ? bestAverageOverWindow(s.streams, bucket.sec, "power") : null;
      if (avgPower !== null && s.sport === "cycling" && (power[bucket.key] === null || avgPower > rawPower[bucket.key])) {
        rawPower[bucket.key] = avgPower;
        power[bucket.key] = { value: Math.round(avgPower), session: s, verifiedOriginal: s.recordingEvidence === "original_digest_verified" };
      }
      if (s.sport === "running") {
        const avgSpeed = bestAverageOverWindow(s.streams, bucket.sec, "speed");
        if (avgSpeed && avgSpeed > 0) {
          const paceMinPerKm = 1000 / (avgSpeed * 60);
          if (pace[bucket.key] === null || paceMinPerKm < pace[bucket.key].value) {
            pace[bucket.key] = { value: paceMinPerKm, session: s, verifiedOriginal: s.recordingEvidence === "original_digest_verified" };
          }
        }
      }
    }
  }

  return { power, pace };
}
