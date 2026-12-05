// base44/shared/periodization.ts
// Deterministic periodization engine. Pure functions, no Deno or browser APIs, so the
// same code runs in the backend functions and in tests.
//
// The plan used to be shaped entirely by the LLM: it chose the block length, the weekly
// volume, whether a week deloaded, and whether a taper existed. That is not reproducible
// and it cannot be validated. This module computes the training skeleton in code and the
// LLM only fills the sessions inside it, which is the same "hardcode the math, let the AI
// write the prose" split the rest of the science layer uses.
//
// What is computed here:
//   - Block horizon from the race calendar, capped by event distance.
//   - Weekly volume targets from the athlete's own recent training, grown at a capped
//     ramp rate (Coggan PMC logic: fitness, not mileage, is what ramps).
//   - 3:1 loading with a planned deload every fourth week.
//   - Distance-specific taper length and depth, with intensity retained.
//   - A recovery week after each race.
//   - Readiness / ACWR / TSB gates that hold or halve the ramp when the athlete is not
//     absorbing load, instead of ramping into a hole.
//
// Sources:
//   - Coggan, A. 2003. Training Stress Score and the Performance Manager Chart.
//     CTL ramp of ~3-8 points/week is the widely used absorption ceiling.
//   - Gabbett, T. 2016. Br J Sports Med 50:273-280. Acute:chronic workload ratio;
//     > 1.3 is the caution band, > 1.5 the spike band.
//   - Bosquet, L. et al. 2007. Med Sci Sports Exerc 39:1358-1365. Meta-analysis of
//     taper: ~2 weeks, 41-60% volume reduction, intensity maintained.
//   - Issurin, V. 2010. Sports Med 40:189-206. Block periodization and the 3:1
//     loading-to-deload ratio used for the mesocycle structure.
//
// Limitations:
//   - Volume is modelled as minutes, not sport-specific distance. Minutes are the unit
//     the plan actually prescribes and the only one comparable across sports.
//   - The ramp ceiling is a population guideline; an individual's true absorption rate
//     varies with training age, which is only crudely captured by the tier.

export const PERIODIZATION_VERSION = 1;

const DAY_MS = 86_400_000;

export type PeriodizationTier = 'conservative' | 'intermediate' | 'aggressive';
export type PeriodizationWeekKind = 'build' | 'deload' | 'taper' | 'race' | 'post_race';

export interface RaceGoalInput {
  name?: string;
  date: string;
  distance?: string;
  target_time?: string;
}

export interface PeriodizationInput {
  /** ISO date (YYYY-MM-DD) the block starts on. */
  today: string;
  raceGoals?: RaceGoalInput[] | null;
  tier?: string | null;
  currentCtl?: number | null;
  currentTsb?: number | null;
  /** Weekly training minutes, chronological (oldest first), most recent last. */
  weeklyMinutesHistory?: number[] | null;
  /** Holistic 0-100 readiness score for the most recent day, when known. */
  readinessScore?: number | null;
  /** Acute:chronic workload ratio, when the history is long enough to compute one. */
  acwr?: number | null;
}

export interface PeriodizationWeek {
  week_number: number;
  start_date: string;
  end_date: string;
  days: string[];
  phase: string;
  kind: PeriodizationWeekKind;
  deload: boolean;
  is_race_week: boolean;
  race_date: string | null;
  /** Prescribed total training minutes for the week (rest days excluded). */
  target_minutes: number;
  target_hours: number;
  /** Approximate training load for the week, for the plan's totals line. */
  target_load: number;
  /** Percentage volume growth applied to this week, 0 for deload/taper weeks. */
  ramp_pct: number;
  focus: string;
}

export interface PeriodizationGuardrails {
  max_session_minutes: number;
  max_long_session_minutes: number;
  /** Allowed deviation of a week's actual minutes from its target, in percent. */
  weekly_tolerance_pct: number;
  ramp_cap_pct: number;
  deload_factor: number;
  peak_weekly_minutes: number;
  baseline_weekly_minutes: number;
  taper_factors: number[];
}

export interface PeriodizationPlan {
  version: number;
  horizon_weeks: number;
  distance_class: string;
  primary_race: RaceGoalInput | null;
  weeks: PeriodizationWeek[];
  guardrails: PeriodizationGuardrails;
  /** Human-readable reasons for the numbers, safe to show the athlete. */
  notes: string[];
  ramp_gate: number;
}

interface TierConfig {
  rampCapPct: number;
  maxSessionMinutes: number;
  maxLongSessionMinutes: number;
  baselineWeeklyMinutes: number;
  deloadEvery: number;
}

// Ramp ceilings follow the CTL absorption bands: ~8 points/week is already aggressive
// for a runner holding a 40-60 CTL, so the conservative tier sits well under it.
const TIERS: Record<PeriodizationTier, TierConfig> = {
  conservative: { rampCapPct: 8, maxSessionMinutes: 120, maxLongSessionMinutes: 90, baselineWeeklyMinutes: 180, deloadEvery: 4 },
  intermediate: { rampCapPct: 10, maxSessionMinutes: 150, maxLongSessionMinutes: 120, baselineWeeklyMinutes: 240, deloadEvery: 4 },
  aggressive: { rampCapPct: 12, maxSessionMinutes: 180, maxLongSessionMinutes: 150, baselineWeeklyMinutes: 300, deloadEvery: 4 },
};

interface DistanceClass {
  id: string;
  pattern: RegExp | null;
  capWeeks: number;
  taperWeeks: number;
}

// Ordered most specific first; the first match wins.
const DISTANCE_CLASSES: DistanceClass[] = [
  { id: 'ultra', pattern: /ultra|\b50\s?k\b|\b100\s?k\b|\b100\s?mi/, capWeeks: 12, taperWeeks: 3 },
  // Half is tested before marathon: "Half Marathon" contains "marathon".
  { id: 'half', pattern: /half|21\.?1|\b21\s?k\b/, capWeeks: 10, taperWeeks: 2 },
  { id: 'marathon', pattern: /marathon|42\.?2|\b42\s?k\b/, capWeeks: 12, taperWeeks: 3 },
  { id: '10k', pattern: /\b10\s?k\b|10\s?km/, capWeeks: 8, taperWeeks: 1 },
  { id: '5k', pattern: /\b5\s?k\b|5\s?km|parkrun/, capWeeks: 8, taperWeeks: 1 },
];

const GENERAL_CLASS: DistanceClass = { id: 'general', pattern: null, capWeeks: 6, taperWeeks: 1 };

// Taper depth by length, as a fraction of peak weekly volume. Bosquet's 41-60%
// reduction is applied across the taper, deepest on the race week's approach.
const TAPER_FACTORS: Record<number, number[]> = {
  1: [0.65],
  2: [0.78, 0.62],
  3: [0.85, 0.72, 0.6],
};

const RACE_WEEK_FACTOR = 0.55;
const POST_RACE_FACTOR = 0.55;
const DELOAD_FACTOR = 0.7;
const MAX_GROWTH_MULTIPLE = 2.2;
const MIN_WEEKLY_MINUTES = 60;
const MAX_WEEKLY_MINUTES = 900;
const WEEKLY_TOLERANCE_PCT = 20;

const FOCUS_BY_PHASE: Record<string, string> = {
  Base: 'Aerobic base: easy volume, strides, strength maintenance',
  Build: 'Threshold development: sustained tempo, progressing long run',
  Peak: 'Race-specific sharpening: VO2max intervals, race-pace blocks',
  Recovery: 'Planned deload: reduced volume, keep some intensity',
  Taper: 'Taper: volume down, intensity and race-pace touch retained',
  'Race week': 'Race week: priming, short activation, race execution',
  'Post-race recovery': 'Post-race recovery: easy movement, restore before rebuilding',
};

function parseISODate(value: string): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d);
  return Number.isFinite(ms) ? ms : null;
}

function toISODate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function addDays(iso: string, days: number): string {
  const ms = parseISODate(iso);
  return ms == null ? iso : toISODate(ms + days * DAY_MS);
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = parseISODate(fromIso);
  const b = parseISODate(toIso);
  if (a == null || b == null) return 0;
  return Math.round((b - a) / DAY_MS);
}

function round(value: number, dp = 0): number {
  if (!Number.isFinite(value)) return 0;
  const f = Math.pow(10, dp);
  return Math.round(value * f) / f;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeTier(tier: string | null | undefined): PeriodizationTier {
  if (tier === 'intermediate' || tier === 'moderate') return 'intermediate';
  if (tier === 'aggressive') return 'aggressive';
  return 'conservative';
}

function classifyDistance(distance: string | undefined | null): DistanceClass {
  if (!distance || typeof distance !== 'string') return GENERAL_CLASS;
  const value = distance.toLowerCase();
  return DISTANCE_CLASSES.find((c) => c.pattern && c.pattern.test(value)) || GENERAL_CLASS;
}

/**
 * Weekly volume baseline from the athlete's own history: the mean of the most recent
 * up-to-four weeks that actually contained training. A block that starts at the athlete's
 * current volume is the only way the ramp rate means anything.
 */
export function estimateBaselineWeeklyMinutes(history: number[] | null | undefined, tier: PeriodizationTier): { minutes: number; weeks: number } {
  const clean = (Array.isArray(history) ? history : [])
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .slice(-4);
  if (clean.length === 0) {
    return { minutes: TIERS[tier].baselineWeeklyMinutes, weeks: 0 };
  }
  const mean = clean.reduce((a, b) => a + b, 0) / clean.length;
  return { minutes: round(clamp(mean, 90, 900)), weeks: clean.length };
}

/**
 * Readiness / load gate on the ramp. Returns a 0-1 multiplier applied to the tier's
 * ramp ceiling. A gate of 0 means the first weeks hold at current volume.
 */
export function rampGate(input: { readinessScore?: number | null; acwr?: number | null; currentTsb?: number | null }): { factor: number; reasons: string[] } {
  let factor = 1;
  const reasons: string[] = [];

  const readiness = input.readinessScore;
  if (typeof readiness === 'number' && Number.isFinite(readiness)) {
    if (readiness < 40) {
      factor = 0;
      reasons.push(`readiness ${Math.round(readiness)}/100 is below 40`);
    } else if (readiness < 55) {
      factor = Math.min(factor, 0.5);
      reasons.push(`readiness ${Math.round(readiness)}/100 is below 55`);
    }
  }

  const acwr = input.acwr;
  if (typeof acwr === 'number' && Number.isFinite(acwr)) {
    if (acwr > 1.3) {
      factor = 0;
      reasons.push(`acute:chronic ratio ${round(acwr, 2)} is above 1.3`);
    } else if (acwr > 1.1) {
      factor = Math.min(factor, 0.5);
      reasons.push(`acute:chronic ratio ${round(acwr, 2)} is above 1.1`);
    }
  }

  const tsb = input.currentTsb;
  if (typeof tsb === 'number' && Number.isFinite(tsb)) {
    if (tsb < -20) {
      factor = 0;
      reasons.push(`form (TSB) is ${round(tsb, 1)}, below -20`);
    } else if (tsb < -10) {
      factor = Math.min(factor, 0.5);
      reasons.push(`form (TSB) is ${round(tsb, 1)}, below -10`);
    }
  }

  return { factor, reasons };
}

/** Per-session ceilings for a tier, so adaptive adjustments obey the same limits as plans. */
export function sessionCeilingForTier(tier?: string | null): { max_session_minutes: number; max_long_session_minutes: number } {
  const config = TIERS[normalizeTier(tier)];
  return { max_session_minutes: config.maxSessionMinutes, max_long_session_minutes: config.maxLongSessionMinutes };
}

/**
 * Build the training skeleton: calendar weeks, phases, volume targets, taper and
 * guardrails. Deterministic for a given input.
 */
export function buildPeriodization(input: PeriodizationInput): PeriodizationPlan {
  const tierKey = normalizeTier(input.tier);
  const tier = TIERS[tierKey];

  const todayMs = parseISODate(input.today);
  const today = todayMs == null ? toISODate(Date.now()) : toISODate(todayMs);

  const goals = (Array.isArray(input.raceGoals) ? input.raceGoals : [])
    .filter((g) => g && parseISODate(g.date) != null && g.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));

  const primaryRace = goals[0] || null;
  const distanceClass = classifyDistance(primaryRace?.distance);
  const lastGoal = goals[goals.length - 1] || null;

  // Week 1 covers days 0-6, so a goal 56 days out needs nine weeks, not eight.
  const weeksToLastGoal = lastGoal
    ? Math.floor(Math.max(0, daysBetween(today, lastGoal.date)) / 7) + 1
    : GENERAL_CLASS.capWeeks;

  // A block that ends the day after the race leaves the athlete with nothing to follow.
  // When the race fits inside the distance cap, one recovery week is appended.
  const raceInsideCap = goals.length > 0 && weeksToLastGoal <= distanceClass.capWeeks;
  const horizonCap = distanceClass.capWeeks + (raceInsideCap ? 1 : 0);
  const horizon = clamp(Math.max(weeksToLastGoal + (raceInsideCap ? 1 : 0), 4), 4, horizonCap);

  const baseline = estimateBaselineWeeklyMinutes(input.weeklyMinutesHistory, tierKey);
  const gate = rampGate({ readinessScore: input.readinessScore, acwr: input.acwr, currentTsb: input.currentTsb });
  const rampCapPct = round(tier.rampCapPct * gate.factor, 1);

  const weeks: PeriodizationWeek[] = [];
  for (let i = 0; i < horizon; i++) {
    const start = addDays(today, i * 7);
    const days: string[] = [];
    for (let d = 0; d < 7; d++) days.push(addDays(start, d));
    weeks.push({
      week_number: i + 1,
      start_date: start,
      end_date: days[6],
      days,
      phase: 'Base',
      kind: 'build',
      deload: false,
      is_race_week: false,
      race_date: null,
      target_minutes: 0,
      target_hours: 0,
      target_load: 0,
      ramp_pct: 0,
      focus: FOCUS_BY_PHASE.Base,
    });
  }

  // Mark every race, its taper, and the recovery week that follows it. Precedence is
  // race > taper > post-race so overlapping goals never erase a race week.
  const kind: (PeriodizationWeekKind | null)[] = new Array(horizon).fill(null);
  for (const goal of goals) {
    const idx = weeks.findIndex((w) => goal.date >= w.start_date && goal.date <= w.end_date);
    if (idx < 0) continue;

    const factors = TAPER_FACTORS[distanceClass.taperWeeks] || TAPER_FACTORS[1];
    const taperLength = factors.length;
    for (let k = 0; k < taperLength; k++) {
      const wi = idx - taperLength + k;
      if (wi < 0) continue;
      if (kind[wi] == null || kind[wi] === 'post_race') kind[wi] = 'taper';
      weeks[wi].ramp_pct = 0;
    }
    kind[idx] = 'race';
    weeks[idx].is_race_week = true;
    weeks[idx].race_date = weeks[idx].race_date && weeks[idx].race_date < goal.date ? weeks[idx].race_date : goal.date;
    if (idx + 1 < horizon && kind[idx + 1] == null) kind[idx + 1] = 'post_race';
  }

  // Taper depth per week, measured back from each race week.
  const taperFactorByWeek: Record<number, number> = {};
  for (const goal of goals) {
    const idx = weeks.findIndex((w) => goal.date >= w.start_date && goal.date <= w.end_date);
    if (idx < 0) continue;
    const factors = TAPER_FACTORS[distanceClass.taperWeeks] || TAPER_FACTORS[1];
    for (let k = 0; k < factors.length; k++) {
      const wi = idx - factors.length + k;
      if (wi < 0) continue;
      taperFactorByWeek[wi] = Math.min(taperFactorByWeek[wi] ?? 1, factors[k]);
    }
  }

  // Forward pass: build weeks grow from the last non-deload target, special weeks are a
  // fraction of the peak reached before them.
  let prevBuildTarget = baseline.minutes;
  let peak = baseline.minutes;
  let buildCount = 0;

  for (let i = 0; i < horizon; i++) {
    const week = weeks[i];
    const special = kind[i];

    if (special === 'race') {
      week.kind = 'race';
      week.phase = 'Race week';
      week.deload = false;
      week.target_minutes = round(clamp(peak * RACE_WEEK_FACTOR, MIN_WEEKLY_MINUTES, MAX_WEEKLY_MINUTES));
    } else if (special === 'taper') {
      week.kind = 'taper';
      week.phase = 'Taper';
      week.deload = false;
      const factor = taperFactorByWeek[i] ?? 0.7;
      week.target_minutes = round(clamp(peak * factor, MIN_WEEKLY_MINUTES, MAX_WEEKLY_MINUTES));
    } else if (special === 'post_race') {
      week.kind = 'post_race';
      week.phase = 'Post-race recovery';
      week.deload = true;
      week.target_minutes = round(clamp(peak * POST_RACE_FACTOR, MIN_WEEKLY_MINUTES, MAX_WEEKLY_MINUTES));
    } else {
      buildCount += 1;
      const isDeload = buildCount % tier.deloadEvery === 0;
      if (isDeload) {
        week.kind = 'deload';
        week.phase = 'Recovery';
        week.deload = true;
        week.target_minutes = round(clamp(prevBuildTarget * DELOAD_FACTOR, MIN_WEEKLY_MINUTES, MAX_WEEKLY_MINUTES));
      } else {
        const ceiling = baseline.minutes * MAX_GROWTH_MULTIPLE;
        const grown = prevBuildTarget * (1 + rampCapPct / 100);
        week.kind = 'build';
        week.phase = 'Build';
        week.ramp_pct = rampCapPct;
        week.target_minutes = round(clamp(Math.min(grown, ceiling), MIN_WEEKLY_MINUTES, MAX_WEEKLY_MINUTES));
        prevBuildTarget = week.target_minutes;
        peak = Math.max(peak, week.target_minutes);
      }
    }

    week.target_hours = round(week.target_minutes / 60, 1);
    week.target_load = round(week.target_minutes * 1.05);
    week.focus = FOCUS_BY_PHASE[week.phase] || FOCUS_BY_PHASE.Build;
  }

  // Name the build phases by where they sit relative to the first race: the earliest
  // third builds the base, the middle develops threshold, the last sharpens.
  const firstRaceIdx = weeks.findIndex((w) => w.kind === 'race');
  const buildIdx = weeks.map((w, i) => (w.kind === 'build' ? i : -1)).filter((i) => i >= 0);
  const referenceEnd = firstRaceIdx >= 0 ? firstRaceIdx : horizon;
  for (const i of buildIdx) {
    const position = referenceEnd > 0 ? i / referenceEnd : 0;
    const phase = position < 0.34 ? 'Base' : position < 0.72 ? 'Build' : 'Peak';
    weeks[i].phase = phase;
    weeks[i].focus = FOCUS_BY_PHASE[phase] || FOCUS_BY_PHASE.Build;
  }

  const notes: string[] = [];
  if (baseline.weeks > 0) {
    notes.push(`Opening volume ${baseline.minutes} min/week, taken from the last ${baseline.weeks} training week${baseline.weeks === 1 ? '' : 's'} on file.`);
  } else {
    notes.push(`No recent training on file, so the block opens at a ${baseline.minutes} min/week baseline for the ${tierKey} tier.`);
  }
  if (gate.factor === 0) {
    notes.push(`Progression held flat: ${gate.reasons.join('; ')}. The block opens at current volume and builds once the signal recovers.`);
  } else if (gate.factor < 1) {
    notes.push(`Progression halved to ${rampCapPct}%/week: ${gate.reasons.join('; ')}.`);
  } else {
    notes.push(`Volume grows at up to ${rampCapPct}%/week, inside the ${tierKey} tier's absorption ceiling.`);
  }
  notes.push(`Deload every fourth build week at ${Math.round(DELOAD_FACTOR * 100)}% of the previous build volume.`);
  if (firstRaceIdx >= 0) {
    const taperWeeks = Math.min(distanceClass.taperWeeks, firstRaceIdx);
    notes.push(`${taperWeeks}-week taper for the ${distanceClass.id} race, volume down to ${Math.round(RACE_WEEK_FACTOR * 100)}% on race week with intensity retained.`);
  }
  if (weeksToLastGoal > horizon) {
    notes.push(`Horizon capped at ${horizon} weeks of the ${weeksToLastGoal} available for a ${distanceClass.id} block; the remainder is described in the phase note.`);
  }

  return {
    version: PERIODIZATION_VERSION,
    horizon_weeks: horizon,
    distance_class: distanceClass.id,
    primary_race: primaryRace,
    weeks,
    guardrails: {
      max_session_minutes: tier.maxSessionMinutes,
      max_long_session_minutes: tier.maxLongSessionMinutes,
      weekly_tolerance_pct: WEEKLY_TOLERANCE_PCT,
      ramp_cap_pct: rampCapPct,
      deload_factor: DELOAD_FACTOR,
      peak_weekly_minutes: round(peak),
      baseline_weekly_minutes: baseline.minutes,
      taper_factors: (TAPER_FACTORS[distanceClass.taperWeeks] || TAPER_FACTORS[1]).slice(),
    },
    notes,
    ramp_gate: gate.factor,
  };
}

/** Compact one-line-per-week table handed to the plan LLM as a hard constraint. */
export function formatPeriodizationTable(plan: PeriodizationPlan): string {
  return plan.weeks
    .map((w) => {
      const tags = [w.kind];
      if (w.is_race_week && w.race_date) tags.push(`race ${w.race_date}`);
      return `Week ${w.week_number} (${w.start_date} to ${w.end_date}) | phase: ${w.phase} | ${tags.join(', ')} | target ${w.target_minutes} min (~${w.target_hours} h, ~${w.target_load} TSS) | focus: ${w.focus}`;
    })
    .join('\n');
}