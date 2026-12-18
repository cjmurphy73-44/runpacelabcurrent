// base44/shared/aerobicDevelopment.ts
// Aerobic development: whether speed or power per heartbeat is moving across
// comparable steady sessions, and whether the effort distribution behind it is
// changing at the same time.
//
// Only comparable easy and long sessions enter the trend, because that is the work
// the efficiency index actually measures. Threshold and interval sessions are
// counted in the distribution but never in the efficiency trend.
//
// Pure: no SDK, no model, no I/O.

import { assessComparability, DOMAIN_LABELS } from './sessionComparability.ts';
import { performanceIndex, sportLabel } from './individualResponse.ts';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (v: number, places = 1) => Math.round(v * 10 ** places) / 10 ** places;
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

export const MIN_DEVELOPMENT_SESSIONS = 6;
export const MIN_DEVELOPMENT_SPAN_DAYS = 28;
export const DEVELOPMENT_WINDOW_DAYS = 182;

const AEROBIC_DOMAINS = new Set(['easy', 'long']);

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

function slopePer30Days(points: { x: number; y: number }[]): number | null {
  if (points.length < 4) return null;
  const mx = mean(points.map((p) => p.x));
  const my = mean(points.map((p) => p.y));
  let sxx = 0;
  let sxy = 0;
  for (const point of points) {
    sxx += (point.x - mx) ** 2;
    sxy += (point.x - mx) * (point.y - my);
  }
  if (sxx <= 0) return null;
  const slope = sxy / sxx;
  return round((Math.exp(slope * 30) - 1) * 100, 1);
}

function distributionOf(sessions: any[]) {
  let easy = 0;
  let moderate = 0;
  let hard = 0;
  let covered = 0;
  for (const session of sessions) {
    const zones = session?.zone_seconds;
    if (!Array.isArray(zones) || zones.length < 5) continue;
    const values = zones.slice(0, 5).map((v) => (finite(v) && v > 0 ? v : 0));
    const total = values.reduce((a, b) => a + b, 0);
    if (total < 60) continue;
    covered += 1;
    easy += values[0] + values[1];
    moderate += values[2];
    hard += values[3] + values[4];
  }
  if (!covered) return null;
  const total = easy + moderate + hard;
  if (total <= 0) return null;
  return {
    sessions: covered,
    easy_pct: round((easy / total) * 100, 0),
    moderate_pct: round((moderate / total) * 100, 0),
    hard_pct: round((hard / total) * 100, 0),
  };
}

/**
 * One sport's development reading. `rows` are comparable aerobic sessions with a
 * performance index already extracted.
 */
function developmentFor(sport: string, rows: any[], allSessions: any[]) {
  const sessions = rows.length;
  const spanDays = sessions > 1 ? daysBetween(rows[0].date, rows[sessions - 1].date) : 0;
  const values = rows.map((row) => row.value);
  const midpoint = Math.floor(rows.length / 2);
  const firstHalf = values.slice(0, midpoint);
  const secondHalf = values.slice(midpoint);
  const firstMean = firstHalf.length ? mean(firstHalf) : null;
  const secondMean = secondHalf.length ? mean(secondHalf) : null;
  const changePct =
    firstMean !== null && secondMean !== null && firstMean > 0
      ? round(((secondMean - firstMean) / firstMean) * 100, 1)
      : null;
  const developmentSufficient = sessions >= MIN_DEVELOPMENT_SESSIONS && spanDays >= MIN_DEVELOPMENT_SPAN_DAYS;
  // A slope drawn from four sessions is noise dressed as a trend, so it is only
  // computed once the sample and the span clear the minimum.
  const slope = developmentSufficient
    ? slopePer30Days(rows.map((row) => ({ x: daysBetween(rows[0].date, row.date), y: Math.log(row.value) })))
    : null;

  const decouplings = rows.map((row) => row.decoupling).filter(finite);
  const decouplingAvg = decouplings.length ? round(mean(decouplings), 1) : null;
  const decouplingTrend =
    decouplings.length >= 4
      ? round(mean(decouplings.slice(Math.floor(decouplings.length / 2))) - mean(decouplings.slice(0, Math.floor(decouplings.length / 2))), 1)
      : null;

  const sufficient = developmentSufficient;
  const streamShare = sessions ? round((rows.filter((row) => row.tier === 'stream').length / sessions) * 100, 0) : null;
  // Confidence follows the sample, not the size of the number: a trend drawn from
  // seven sessions is reported as low confidence even when it clears the minimum.
  const confidence = !sufficient || sessions < 9
    ? 'low'
    : sessions >= 12 && spanDays >= 56 && (streamShare ?? 0) >= 50
      ? 'high'
      : 'moderate';

  const trend =
    !sufficient || slope === null
      ? 'insufficient'
      : slope >= 1.5
        ? 'improving'
        : slope <= -1.5
          ? 'declining'
          : 'stable';

  const sportSessions = allSessions.filter((session) => {
    const mapped = session.sport === 'trail_running' ? 'running' : session.sport;
    return mapped === sport;
  });

  return {
    sport,
    label: sportLabel(sport),
    unit: sport === 'cycling' ? 'W per bpm' : 'm/s per bpm',
    available: sufficient,
    reason: sufficient
      ? null
      : sessions < MIN_DEVELOPMENT_SESSIONS
        ? 'sessions_below_minimum'
        : 'span_too_short',
    sessions,
    span_days: spanDays,
    stream_share_pct: streamShare,
    efficiency_first_half: firstMean === null ? null : round(firstMean, 4),
    efficiency_second_half: secondMean === null ? null : round(secondMean, 4),
    change_pct: changePct,
    slope_pct_per_30d: slope,
    trend,
    decoupling_avg_pct: decouplingAvg,
    decoupling_trend_pct: decouplingTrend,
    decoupling_state:
      decouplingAvg === null
        ? 'not_recorded'
        : decouplingAvg > 8
          ? 'drifting'
          : decouplingAvg < 3
            ? 'stable'
            : 'moderate',
    distribution: distributionOf(sportSessions),
    confidence,
    provenance: {
      efficiency: 'measured',
      trend: 'calculated',
      distribution: distributionOf(sportSessions) ? 'measured' : 'not_recorded',
    },
  };
}

export interface DevelopmentInput {
  sessions?: any[];
  asOf: string;
  thresholdHr?: number | null;
  windowDays?: number;
}

/**
 * The aerobic development block: one reading per sport with enough comparable
 * steady work, plus the evidence that is missing.
 */
export function buildAerobicDevelopment(input: DevelopmentInput) {
  const asOf = input.asOf;
  const windowDays = input.windowDays ?? DEVELOPMENT_WINDOW_DAYS;
  const windowStart = addDays(asOf, -windowDays);
  const sessions = (input.sessions ?? []).filter(
    (session) => typeof session?.date === 'string' && session.date >= windowStart && session.date <= asOf,
  );

  const rowsBySport = new Map<string, any[]>();
  let comparableAerobic = 0;
  let excludedUnstable = 0;
  let excludedShort = 0;

  for (const session of sessions) {
    const reading = assessComparability(session, { thresholdHr: input.thresholdHr ?? null });
    if (!AEROBIC_DOMAINS.has(reading.domain)) continue;
    if (!reading.comparable) {
      if (reading.reasons.includes('unstable_effort')) excludedUnstable += 1;
      if (reading.reasons.includes('too_short')) excludedShort += 1;
      continue;
    }
    const index = performanceIndex(session);
    if (!index) continue;
    comparableAerobic += 1;
    const list = rowsBySport.get(index.sport) ?? [];
    list.push({
      date: session.date,
      value: index.value,
      tier: index.tier,
      decoupling: finite(session?.aerobic_decoupling) ? session.aerobic_decoupling : null,
    });
    rowsBySport.set(index.sport, list);
  }

  const sports = Array.from(rowsBySport.entries())
    .map(([sport, rows]) =>
      developmentFor(
        sport,
        [...rows].sort((a, b) => (a.date < b.date ? -1 : 1)),
        sessions,
      ),
    )
    .sort((a, b) => (b.available ? 1 : 0) - (a.available ? 1 : 0) || b.sessions - a.sessions);

  const evidenceGaps: string[] = [];
  if (!sessions.length) {
    evidenceGaps.push('No sessions are recorded in the development window.');
  }
  if (!sports.length) {
    evidenceGaps.push(
      'No comparable easy or long session carries both a heart rate and a distance or power, so no efficiency trend can be built.',
    );
  }
  for (const sport of sports) {
    if (!sport.available) {
      evidenceGaps.push(
        `${sport.label} has ${sport.sessions} comparable aerobic session${sport.sessions === 1 ? '' : 's'} across ${sport.span_days} days; ${MIN_DEVELOPMENT_SESSIONS} sessions across ${MIN_DEVELOPMENT_SPAN_DAYS} days are needed for a trend.`,
      );
    }
    if (sport.decoupling_avg_pct === null) {
      evidenceGaps.push(
        `${sport.label} sessions carry no aerobic decoupling value, so heart-rate drift is not assessed.`,
      );
    }
    if (!sport.distribution) {
      evidenceGaps.push(`${sport.label} sessions carry no zone distribution, so the intensity mix is not shown.`);
    }
  }
  if (excludedUnstable > 0) {
    evidenceGaps.push(
      `${excludedUnstable} aerobic session${excludedUnstable === 1 ? '' : 's'} drifted more than 10% between pace and heart rate and were left out of the trend.`,
    );
  }
  if (excludedShort > 0) {
    evidenceGaps.push(
      `${excludedShort} aerobic session${excludedShort === 1 ? '' : 's'} were shorter than the comparison minimum and were left out.`,
    );
  }

  return {
    available: sports.some((sport) => sport.available),
    window: { start: windowStart, end: asOf, days: windowDays },
    comparable_aerobic_sessions: comparableAerobic,
    sports,
    evidence_gaps: evidenceGaps,
    limitations: [
      'Efficiency factor is speed or power per heartbeat. It responds to fitness, heat, terrain, fatigue and motivation, and none of those are separated here.',
      'Elevation gain is not stored on sessions, so grade is only controlled for when the ingest pipeline already normalised it.',
      'A trend describes the recorded sessions. It does not promise that the next block will continue it.',
    ],
    note:
      'Only comparable easy and long sessions enter the efficiency trend. Threshold and interval work is counted in the distribution and modelled separately.',
    domain_labels: DOMAIN_LABELS,
  };
}