// base44/shared/responseIntelligence.ts
// Assembles the athlete-facing response assessment from the deterministic blocks.
//
// This is the one place the pieces are combined, so the handler stays a thin
// read-and-store shell and every consumer sees the same numbers. Nothing here
// computes a second version of anything: the response model, the aerobic
// development trend, the trajectory and the combined reading each come from their
// own module and are passed through unchanged.
//
// Pure: no SDK, no model, no I/O.

import { addDays } from './weeklySynthesis.ts';
import { buildResponseBlock } from './individualResponse.ts';
import { buildAdaptationBlock } from './athleteAdaptation.ts';
import { buildAerobicDevelopment } from './aerobicDevelopment.ts';
import { buildPerformanceTrajectory } from './performanceTrajectory.ts';
import { buildTrainingIntelligence } from './trainingIntelligence.ts';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function meanOf(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

/** Readiness over the last 14 days against the 14 before it. */
function readinessWindow(metrics: any[], asOf: string) {
  const recentFrom = addDays(asOf, -13);
  const priorFrom = addDays(asOf, -27);
  const recent: number[] = [];
  const prior: number[] = [];
  for (const row of metrics) {
    if (!finite(row?.readiness_score) || typeof row?.date !== 'string') continue;
    if (row.date >= recentFrom && row.date <= asOf) recent.push(row.readiness_score as number);
    else if (row.date >= priorFrom && row.date < recentFrom) prior.push(row.readiness_score as number);
  }
  return { recent: meanOf(recent), prior: meanOf(prior), days: recent.length };
}

function consistencyOf(sessions: any[], asOf: string) {
  const from = addDays(asOf, -27);
  const count = sessions.filter((row) => typeof row?.date === 'string' && row.date >= from && row.date <= asOf).length;
  return { sessions_per_week: count / 4, complete_weeks: null };
}

function peakCtlOf(metrics: any[], asOf: string): number | null {
  // A recent peak, not an all-time one: readiness should reflect the capacity the
  // athlete has built back recently, not a high-water mark from six months ago.
  const from = addDays(asOf, -89);
  let peak: number | null = null;
  for (const row of metrics) {
    if (typeof row?.date !== 'string' || row.date > asOf || row.date < from) continue;
    if (!finite(row?.calculated_ctl) || (row.calculated_ctl as number) <= 0) continue;
    peak = peak === null ? (row.calculated_ctl as number) : Math.max(peak, row.calculated_ctl as number);
  }
  return peak;
}

/** Share of the last 28 days recorded in the sport whose response is modelled. */
function specificityOf(sessions: any[], asOf: string, primarySport: string | null): number | null {
  if (!primarySport) return null;
  const from = addDays(asOf, -27);
  const recent = sessions.filter((row) => typeof row?.date === 'string' && row.date >= from && row.date <= asOf);
  if (!recent.length) return null;
  const mapped = (sport: unknown) => (sport === 'trail_running' ? 'running' : sport);
  const inSport = recent.filter((row) => mapped(row?.sport) === primarySport).length;
  return (inSport / recent.length) * 100;
}

export interface ResponseIntelligenceInput {
  athleteId: string;
  asOf: string;
  sessions?: any[];
  metrics?: any[];
  planSessions?: any[];
  proposal?: any;
  adaptation?: any;
  weekly?: any[];
  tauFitness?: number | null;
  tauFatigue?: number | null;
  thresholdHr?: number | null;
  tier?: string | null;
}

export function buildResponseIntelligence(input: ResponseIntelligenceInput) {
  const sessions = Array.isArray(input.sessions) ? input.sessions : [];
  const metrics = Array.isArray(input.metrics) ? input.metrics : [];

  const block = buildResponseBlock({
    athleteId: input.athleteId,
    asOf: input.asOf,
    sessions,
    metrics,
    planSessions: input.planSessions ?? [],
    proposal: input.proposal,
    tauFitness: input.tauFitness ?? null,
    tauFatigue: input.tauFatigue ?? null,
    thresholdHr: input.thresholdHr ?? null,
  });

  // The multi-week assessment is reused when it exists. When it does not, it is
  // computed here from the same owner-scoped rows, so the combined reading is never
  // left uncertain merely because a separate page has not been opened yet. Nothing
  // is written: this is the same deterministic function, called with the same data.
  const adaptation = buildAdaptationBlock({
      athleteId: input.athleteId,
      asOf: input.asOf,
      tier: input.tier ?? null,
      sessions,
      metrics,
      planSessions: input.planSessions ?? [],
      syntheses: input.weekly ?? [],
      hasActivePlan: (input.planSessions ?? []).length > 0,
    });

  const development = buildAerobicDevelopment({
    sessions,
    asOf: input.asOf,
    thresholdHr: input.thresholdHr ?? null,
  });

  const trajectory = buildPerformanceTrajectory({
    asOf: input.asOf,
    response: block,
    adaptation,
    currentForm: block.current_form,
    readiness: readinessWindow(metrics, input.asOf),
    consistency: consistencyOf(sessions, input.asOf),
    peakCtl: peakCtlOf(metrics, input.asOf),
    specificityPct: specificityOf(sessions, input.asOf, block.primary_sport),
    adherence: adaptation?.adherence,
  });

  const intelligence = buildTrainingIntelligence({
    asOf: input.asOf,
    response: block,
    adaptation,
    weekly: input.weekly ?? [],
    currentForm: block.current_form,
  });

  return { ...block, development, trajectory, intelligence };
}