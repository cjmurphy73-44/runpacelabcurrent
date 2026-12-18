// base44/shared/sessionComparability.ts
// Decides which recorded sessions may enter a physiological comparison, and which
// intensity domain each session belongs to.
//
// The rule this module exists to enforce: a personal response is only fitted to
// sessions that are actually comparable. A 4 x 1 km interval session and a 90-minute
// easy run do not measure the same thing, so pooling them produces a single number
// that describes neither. Every exclusion is named, so the athlete can see why a
// session was left out instead of silently losing data.
//
// Pure: no SDK, no model, no I/O.

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (v: number, places = 1) => Math.round(v * 10 ** places) / 10 ** places;

export const MIN_COMPARABLE_MINUTES = 20;
export const HR_COVERAGE_MIN_PCT = 80;
export const MAX_DECOUPLING_PCT = 10;
export const HOT_TEMPERATURE_C = 28;
export const COLD_TEMPERATURE_C = 0;
export const HUMID_TEMPERATURE_C = 24;
export const HUMID_PCT = 85;
export const LONG_SESSION_MINUTES = 90;

export const DOMAINS = ['easy', 'long', 'threshold', 'interval', 'unknown'] as const;
export type IntensityDomain = (typeof DOMAINS)[number];

export const DOMAIN_LABELS: Record<IntensityDomain, string> = {
  easy: 'Easy aerobic',
  long: 'Long aerobic',
  threshold: 'Threshold',
  interval: 'Interval',
  unknown: 'Unclassified',
};

export const REASON_LABELS: Record<string, string> = {
  unsupported_sport: 'Sport is not modelled',
  too_short: 'Shorter than the comparison minimum',
  no_reliable_heart_rate: 'No reliable heart rate',
  implausible_heart_rate: 'Heart rate outside the plausible range',
  no_power: 'No power recorded',
  no_distance: 'No distance recorded',
  unstable_effort: 'Pace and heart rate drifted apart',
  environment_extreme: 'Heat, cold or humidity outside the comparison band',
  intensity_unclassified: 'Intensity could not be classified',
};

const MODELLED_SPORTS = new Set(['running', 'trail_running', 'cycling', 'swimming']);

export function minutesOf(session: any): number | null {
  const seconds = session?.duration_seconds;
  if (finite(seconds) && seconds > 0) return seconds / 60;
  const minutes = session?.duration_minutes;
  return finite(minutes) && minutes > 0 ? minutes : null;
}

/** Lactate threshold heart rate, or 85% of maximum when no threshold is recorded. */
export function thresholdHrOf(athlete: any): number | null {
  const lthr = athlete?.lactate_threshold_hr;
  if (finite(lthr) && lthr >= 100 && lthr <= 210) return lthr;
  const max = athlete?.max_heart_rate;
  if (finite(max) && max >= 120 && max <= 220) return Math.round(max * 0.85);
  return null;
}

function zoneShares(session: any) {
  const zones = session?.zone_seconds;
  if (!Array.isArray(zones) || zones.length < 5) return null;
  const values = zones.slice(0, 5).map((value) => (finite(value) && value > 0 ? value : 0));
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total < 60) return null;
  return {
    easy: (values[0] + values[1]) / total,
    moderate: values[2] / total,
    hard: (values[3] + values[4]) / total,
    method: session?.zone_method ?? null,
    total,
  };
}

/**
 * Which intensity domain the session sits in. Zones are preferred when they were
 * built from a stream or laps; a single-zone average estimate and a heart-rate
 * ratio against threshold are both accepted but marked as estimated, so a domain
 * never claims to be measured when it is inferred.
 */
export function classifyDomain(
  session: any,
  opts: { thresholdHr?: number | null } = {},
): { domain: IntensityDomain; confidence: 'measured' | 'estimated' | 'unknown'; basis: string } {
  const minutes = minutesOf(session);
  const shares = zoneShares(session);

  if (shares) {
    const measured = shares.method === 'stream' || shares.method === 'laps';
    const domain: IntensityDomain =
      shares.hard >= 0.2 ? 'interval' : shares.moderate >= 0.25 ? 'threshold' : 'easy';
    const finalDomain: IntensityDomain =
      domain === 'easy' && finite(minutes) && minutes >= LONG_SESSION_MINUTES ? 'long' : domain;
    return {
      domain: finalDomain,
      confidence: measured ? 'measured' : 'estimated',
      basis: measured ? `zone_seconds from ${shares.method} samples` : 'zone_seconds from an average-heart-rate estimate',
    };
  }

  const hr = session?.avg_hr;
  const threshold = opts.thresholdHr;
  if (finite(hr) && finite(threshold) && threshold > 0) {
    const ratio = hr / threshold;
    const domain: IntensityDomain = ratio >= 0.99 ? 'interval' : ratio >= 0.9 ? 'threshold' : 'easy';
    const finalDomain: IntensityDomain =
      domain === 'easy' && finite(minutes) && minutes >= LONG_SESSION_MINUTES ? 'long' : domain;
    return {
      domain: finalDomain,
      confidence: 'estimated',
      basis: `average heart rate at ${Math.round(ratio * 100)}% of threshold`,
    };
  }

  return { domain: 'unknown', confidence: 'unknown', basis: 'no zone distribution and no threshold heart rate' };
}

export interface Comparability {
  comparable: boolean;
  sport: string;
  domain: IntensityDomain;
  domain_confidence: 'measured' | 'estimated' | 'unknown';
  domain_basis: string;
  tier: 'stream' | 'summary';
  minutes: number | null;
  reasons: string[];
  notes: string[];
  environment: { temperature_c: number | null; humidity_pct: number | null; flagged: boolean };
  provenance: { load_source: string | null; source_format: string | null; provider: string | null };
}

export function tierOf(session: any): 'stream' | 'summary' {
  const coverage = session?.load_coverage_pct;
  return session?.load_source === 'stream' && finite(coverage) &&
    coverage >= HR_COVERAGE_MIN_PCT && coverage <= 100
    ? 'stream'
    : 'summary';
}

/**
 * The full comparability reading for one session. `reasons` is the exclusion list:
 * an empty list means the session may enter a fit. `notes` records something the
 * data cannot control for, which is reported but does not exclude the session.
 */
export function assessComparability(
  session: any,
  opts: { thresholdHr?: number | null } = {},
): Comparability {
  const minutes = minutesOf(session);
  const domain = classifyDomain(session, opts);
  const hr = session?.avg_hr;
  const maxHr = session?.max_hr;
  const reasons: string[] = [];
  const notes: string[] = [];

  if (!MODELLED_SPORTS.has(session?.sport)) reasons.push('unsupported_sport');
  if (!finite(minutes) || minutes < MIN_COMPARABLE_MINUTES) reasons.push('too_short');

  if (!finite(hr) || hr < 70 || hr > 200) reasons.push('no_reliable_heart_rate');
  else if (finite(maxHr) && hr > maxHr) reasons.push('implausible_heart_rate');

  if (session?.sport === 'cycling') {
    if (!finite(session?.avg_power) || session.avg_power <= 0) reasons.push('no_power');
  } else if (session?.sport === 'running' || session?.sport === 'trail_running' || session?.sport === 'swimming') {
    if (!finite(session?.distance_km) || session.distance_km <= 0) reasons.push('no_distance');
  }

  const decoupling = session?.aerobic_decoupling;
  if (finite(decoupling) && Math.abs(decoupling) > MAX_DECOUPLING_PCT) reasons.push('unstable_effort');

  const temperature = finite(session?.temperature_c) ? session.temperature_c : null;
  const humidity = finite(session?.humidity_pct) ? session.humidity_pct : null;
  const environmentFlagged =
    (temperature !== null && (temperature >= HOT_TEMPERATURE_C || temperature <= COLD_TEMPERATURE_C)) ||
    (temperature !== null && humidity !== null && temperature >= HUMID_TEMPERATURE_C && humidity >= HUMID_PCT);
  if (environmentFlagged) reasons.push('environment_extreme');

  // An unclassifiable session is still a comparable session: it simply cannot be
  // placed in an intensity domain, so it is named as a limitation rather than
  // thrown away.
  if (domain.domain === 'unknown') {
    notes.push('Intensity could not be classified: no zone distribution and no threshold heart rate.');
  }

  if (session?.sport === 'trail_running') {
    notes.push('Terrain varies on trail sessions and elevation gain is not recorded, so grade is not controlled for.');
  }
  if (session?.load_source !== 'stream') {
    notes.push('Load and heart rate come from session averages rather than a verified stream.');
  } else if (finite(session?.load_coverage_pct) && session.load_coverage_pct < HR_COVERAGE_MIN_PCT) {
    notes.push(`The heart-rate stream covers ${Math.round(session.load_coverage_pct)}% of the session.`);
  }

  return {
    comparable: reasons.length === 0,
    sport: session?.sport ?? 'other',
    domain: domain.domain,
    domain_confidence: domain.confidence,
    domain_basis: domain.basis,
    tier: tierOf(session),
    minutes: finite(minutes) ? round(minutes) : null,
    reasons,
    notes,
    environment: { temperature_c: temperature, humidity_pct: humidity, flagged: environmentFlagged },
    provenance: {
      load_source: session?.load_source ?? null,
      source_format: session?.source_format ?? null,
      provider: session?.source_provider ?? null,
    },
  };
}

/**
 * The audit shown with the response. A session is counted once, under its first
 * exclusion reason, so the counts add up to the number assessed.
 */
export function summariseComparability(readings: Comparability[]) {
  const byReason: Record<string, number> = {};
  const byDomain: Record<string, number> = { easy: 0, long: 0, threshold: 0, interval: 0, unknown: 0 };
  const byConfidence: Record<string, number> = { measured: 0, estimated: 0, unknown: 0 };
  let comparable = 0;
  let stream = 0;
  let environmentFlagged = 0;
  let terrainFlagged = 0;

  for (const reading of readings) {
    byDomain[reading.domain] = (byDomain[reading.domain] ?? 0) + 1;
    byConfidence[reading.domain_confidence] = (byConfidence[reading.domain_confidence] ?? 0) + 1;
    if (reading.tier === 'stream') stream += 1;
    if (reading.environment.flagged) environmentFlagged += 1;
    if (reading.sport === 'trail_running') terrainFlagged += 1;
    if (reading.comparable) {
      comparable += 1;
      continue;
    }
    const primary = reading.reasons[0] ?? 'other';
    byReason[primary] = (byReason[primary] ?? 0) + 1;
  }

  const assessed = readings.length;
  return {
    assessed,
    comparable,
    excluded: assessed - comparable,
    comparable_pct: assessed ? round((comparable / assessed) * 100, 0) : null,
    stream_sessions: stream,
    stream_share_pct: assessed ? round((stream / assessed) * 100, 0) : null,
    by_reason: byReason,
    by_domain: byDomain,
    domain_confidence: byConfidence,
    environment_flagged: environmentFlagged,
    terrain_flagged: terrainFlagged,
    elevation_recorded: false,
    note:
      assessed === 0
        ? 'No sessions were recorded in the window, so there is nothing to compare.'
        : 'A session is counted once, under the first reason it was left out. Exclusions are reported rather than filled in. Stream coverage here describes heart-rate load coverage only; pace and power channel completeness are not independently verified by this comparison.',
  };
}