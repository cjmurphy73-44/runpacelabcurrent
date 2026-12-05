// One canonical sport vocabulary shared by every ingest path, the entity enums and
// the app's pickers. A provider label is mapped here once so a rowing session is
// stored as rowing (and shown as rowing) instead of collapsing into "other".
export const VALID_WORKOUT_SPORTS = [
  'running',
  'trail_running',
  'walking',
  'hiking',
  'cycling',
  'mountain_biking',
  'e_bike',
  'swimming',
  'rowing',
  'kayaking',
  'cross_country_skiing',
  'downhill_skiing',
  'snowboarding',
  'strength',
  'yoga',
  'elliptical',
  'stair_climbing',
  'tennis',
  'soccer',
  'climbing',
  'boxing',
  'triathlon',
  'other',
];

export function isWorkoutSport(value: unknown): value is string {
  return typeof value === 'string' && VALID_WORKOUT_SPORTS.includes(value);
}

// Maps a raw activity-type string from a wearable export (COROS, Garmin, Strava, …)
// onto our sport vocabulary. Order matters: the specific forms are tested before the
// generic ones so "trail running", "e-bike" and "cross-country skiing" are not
// swallowed by "run", "bike" and "ski".
export function normalizeSport(raw: unknown): string {
  if (!raw) return 'running';
  const s = String(raw).trim().toLowerCase();
  if (!s) return 'running';
  if (/trail\s*-?\s*run/.test(s)) return 'trail_running';
  if (/run|jog/.test(s)) return 'running';
  if (/walk/.test(s)) return 'walking';
  if (/hike|trek|rambl/.test(s)) return 'hiking';
  if (/e[\s-]?bike|ebike|pedelec|electric\s*bike/.test(s)) return 'e_bike';
  if (/mountain\s*-?\s*bik|\bmtb\b|downhill\s*-?\s*bik|enduro\s*bik/.test(s)) return 'mountain_biking';
  if (/bike|cycl|ride|bicycle|spin|velomobile/.test(s)) return 'cycling';
  if (/swim/.test(s)) return 'swimming';
  if (/row|erg\b|ergometer/.test(s)) return 'rowing';
  if (/kayak|canoe|paddl|\bsup\b|surf\s*ski|whitewater/.test(s)) return 'kayaking';
  if (/cross\s*-?\s*country\s*ski|nordic\s*ski|\bxcs\b|skate\s*ski|roller\s*ski/.test(s)) return 'cross_country_skiing';
  if (/snowboard/.test(s)) return 'snowboarding';
  if (/ski/.test(s)) return 'downhill_skiing';
  if (/strength|gym|weight|hiit|core|lift|crossfit|circuit/.test(s)) return 'strength';
  if (/yoga|pilates|mobility|stretch|meditat|breath/.test(s)) return 'yoga';
  if (/elliptical|cross\s*trainer|crosstrainer/.test(s)) return 'elliptical';
  if (/stair|step\s*climb|stepper/.test(s)) return 'stair_climbing';
  if (/tennis|squash|badminton|pickleball|padel|racket|racquet/.test(s)) return 'tennis';
  if (/soccer|football|futsal/.test(s)) return 'soccer';
  if (/climb|boulder/.test(s)) return 'climbing';
  if (/box|martial|kickbox|mma\b|jiu|judo|karate|taekwondo/.test(s)) return 'boxing';
  if (/tri(athlon)?|duathlon|multisport|aquathlon/.test(s)) return 'triathlon';
  return 'other';
}