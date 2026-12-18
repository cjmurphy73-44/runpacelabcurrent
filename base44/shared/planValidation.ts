// base44/shared/planValidation.ts
// Validation helpers for AI-generated training plans and adaptive adjustments.
// Prevents malformed, out-of-bounds, or unsafe AI output from being persisted
// or applied to an athlete's training schedule. Used by generateTrainingPlan,
// commitTrainingPlan, autoReplanOnDeviation, and requestMicroadjustment.
//
// Design principle: the LLM is advisory — the server is authoritative. AI
// output is validated against known constraints (supported sports/zones,
// bounded durations, expected calendar dates, known session ids) before
// anything is written. When validation fails the caller returns a clear,
// recoverable error without partially applying changes.

export const PLAN_SPORTS = ['running', 'cycling', 'swimming', 'strength', 'walking', 'triathlon', 'other'];
export const PLAN_INTENSITY_ZONES = ['rest', 'recovery', 'easy', 'tempo', 'threshold', 'interval', 'long', 'race', 'Z1', 'Z2', 'Z3', 'Z4', 'Z5', ''];
const MAX_DURATION_MIN = 600; // 10 h — anything beyond is implausible for a single session

function isSupportedSport(sport: any): boolean {
  if (!sport || typeof sport !== 'string') return false;
  return PLAN_SPORTS.includes(sport);
}

function isSupportedZone(zone: any): boolean {
  if (!zone) return true;
  if (typeof zone !== 'string') return false;
  return PLAN_INTENSITY_ZONES.some(value => value.toLowerCase() === zone.trim().toLowerCase());
}

function isValidDuration(d: any): boolean {
  return typeof d === 'number' && Number.isFinite(d) && d >= 0 && d <= MAX_DURATION_MIN;
}

function isISODate(s: any): boolean {
  if (!s || typeof s !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export interface PlanValidationResult {
  valid: boolean;
  errors: string[];
  sanitized: any | null;
}

/**
 * Validate the structure of an LLM-generated training plan before persisting.
 * When `expectedWeekDates` is supplied, every day's date must appear in that
 * calendar. Returns a sanitized copy safe to persist, or errors explaining
 * why the plan was rejected.
 */
export function validatePlanStructure(plan: any, expectedWeekDates: any[] | null): PlanValidationResult {
  const errors: string[] = [];
  if (!plan || typeof plan !== 'object') {
    return { valid: false, errors: ['Plan is empty or not an object'], sanitized: null };
  }

  if (!plan.plan_title || typeof plan.plan_title !== 'string') {
    errors.push('Missing or invalid plan_title');
  }

  if (!Array.isArray(plan.weekly_plans) || plan.weekly_plans.length === 0) {
    return { valid: false, errors: ['weekly_plans must be a non-empty array'], sanitized: null };
  }

  const expectedDateSet = new Set<string>();
  if (expectedWeekDates) {
    for (const w of expectedWeekDates) {
      for (const d of (w.days || [])) expectedDateSet.add(d);
    }
  }

  const sanitizedWeeks: any[] = [];
  for (let wi = 0; wi < plan.weekly_plans.length; wi++) {
    const week = plan.weekly_plans[wi];
    if (!week || typeof week !== 'object') { errors.push(`Week ${wi + 1}: not an object`); continue; }
    if (typeof week.week_number !== 'number') errors.push(`Week ${wi + 1}: missing week_number`);
    if (!Array.isArray(week.days) || week.days.length === 0) {
      errors.push(`Week ${wi + 1}: days must be a non-empty array`);
      continue;
    }
    const sanitizedDays: any[] = [];
    for (let di = 0; di < week.days.length; di++) {
      const day = week.days[di];
      if (!day || typeof day !== 'object') { errors.push(`Week ${wi + 1} day ${di + 1}: not an object`); continue; }
      if (!isISODate(day.date)) {
        errors.push(`Week ${wi + 1} day ${di + 1}: invalid date "${day.date}"`);
      } else if (expectedDateSet.size > 0 && !expectedDateSet.has(day.date)) {
        errors.push(`Week ${wi + 1} day ${di + 1}: date "${day.date}" not in expected calendar`);
      }
      const sport = typeof day.sport === 'string' && day.sport
        ? day.sport.trim().toLowerCase()
        : day.sport || 'running';
      if (!isSupportedSport(sport)) {
        errors.push(`Week ${wi + 1} day ${di + 1}: unsupported sport "${sport}"`);
      }
      const sessionType = typeof day.session_type === 'string' ? day.session_type.trim().toLowerCase() : '';
      const isRest = sessionType === 'rest';
      if (!isRest && !isValidDuration(day.prescribed_duration_minutes)) {
        errors.push(`Week ${wi + 1} day ${di + 1}: invalid duration ${day.prescribed_duration_minutes}`);
      }
      const inputZone = typeof day.prescribed_intensity_zone === 'string'
        ? day.prescribed_intensity_zone.trim()
        : day.prescribed_intensity_zone;
      const zone = (isRest || sport === 'strength') && typeof inputZone === 'string' && inputZone.toLowerCase() === 'n/a'
        ? ''
        : inputZone;
      if (zone && !isSupportedZone(zone)) {
        errors.push(`Week ${wi + 1} day ${di + 1}: unsupported zone "${zone}"`);
      }
      sanitizedDays.push({
        date: day.date,
        day_name: day.day_name || '',
        session_type: sessionType || 'rest',
        sport: isSupportedSport(sport) ? sport : 'running',
        title: day.title || '',
        prescribed_duration_minutes: isValidDuration(day.prescribed_duration_minutes)
          ? Math.round(day.prescribed_duration_minutes) : 0,
        prescribed_intensity_zone: zone || '',
        description: day.description || '',
      });
    }
    sanitizedWeeks.push({ ...week, days: sanitizedDays });
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized: errors.length === 0 ? { ...plan, weekly_plans: sanitizedWeeks } : null,
  };
}

export interface PeriodizationCheck {
  valid: boolean;
  errors: string[];
  weekly: { week_number: number; kind: string; target: number; actual: number }[];
}

/**
 * Validate an LLM-generated plan against the deterministic periodization skeleton.
 * Structural validation proves the plan is well-formed; this proves it is the plan the
 * athlete's physiology called for. Every week must land near its computed volume target,
 * deload and taper weeks must actually be lighter, and no session may exceed the
 * per-session ceiling for the athlete's tier.
 */
export function validatePlanAgainstPeriodization(plan: any, periodization: any): PeriodizationCheck {
  const weeks = Array.isArray(periodization?.weeks) ? periodization.weeks : [];
  const guard = periodization?.guardrails || {};
  const tolerance = (typeof guard.weekly_tolerance_pct === 'number' ? guard.weekly_tolerance_pct : 20) / 100;
  const maxSession = typeof guard.max_session_minutes === 'number' ? guard.max_session_minutes : MAX_DURATION_MIN;

  const errors: string[] = [];
  const weekly: PeriodizationCheck['weekly'] = [];
  if (weeks.length === 0) return { valid: true, errors: [], weekly };

  // A return block caps effort for its opening weeks. This is the safety-critical part of a
  // graded return, so it is enforced here rather than trusted to the model.
  const capUntil = typeof periodization?.intensity_cap?.until_week === 'number'
    ? periodization.intensity_cap.until_week : 0;
  const HARD_EFFORT_ZONES = new Set(['z3', 'z4', 'z5', 'tempo', 'threshold', 'interval', 'race']);
  const isHardEffort = (day: any) => {
    if (!day || day.session_type === 'rest') return false;
    if (day.session_type === 'quality' || day.session_type === 'race') return true;
    return HARD_EFFORT_ZONES.has(String(day.prescribed_intensity_zone || '').trim().toLowerCase());
  };

  const planWeeks: any[] = Array.isArray(plan?.weekly_plans) ? plan.weekly_plans : [];
  const byNumber = new Map<number, any>();
  planWeeks.forEach((w, i) => byNumber.set(typeof w?.week_number === 'number' ? w.week_number : i + 1, w));

  let previousTaperMinutes: number | null = null;

  for (const week of weeks) {
    const planWeek = byNumber.get(week.week_number);
    if (!planWeek) {
      errors.push(`Week ${week.week_number} is missing from the plan`);
      continue;
    }
    const days: any[] = Array.isArray(planWeek.days) ? planWeek.days : [];
    let actual = 0;
    for (const day of days) {
      if (!day) continue;
      const minutes = typeof day.prescribed_duration_minutes === 'number' ? day.prescribed_duration_minutes : 0;
      if (day.session_type !== 'rest' && minutes > maxSession) {
        errors.push(`Week ${week.week_number} ${day.date}: ${minutes} min is above the ${maxSession} min session ceiling`);
      }
      if (day.session_type !== 'rest') actual += minutes;
    }
    weekly.push({ week_number: week.week_number, kind: week.kind, target: week.target_minutes, actual });

    if (capUntil > 0 && week.week_number <= capUntil) {
      const hard = days.find(isHardEffort);
      if (hard) {
        errors.push(`Week ${week.week_number} ${hard.date}: "${hard.prescribed_intensity_zone || hard.session_type}" is above the easy-effort cap for a graded return`);
      }
    }

    // Without clearance a return block must not contain running at all, whatever the model wrote.
    if (periodization?.mode === 'return_to_training' && periodization?.run_allowed === false) {
      const running = days.find((d: any) => d && d.session_type !== 'rest' &&
        String(d.sport || '').trim().toLowerCase() === 'running');
      if (running) {
        errors.push(`Week ${week.week_number} ${running.date}: running is prescribed but a return to running has not been cleared`);
      }
    }

    const target = typeof week.target_minutes === 'number' ? week.target_minutes : 0;
    if (target > 0) {
      if (week.kind === 'build') {
        if (actual > target * (1 + tolerance)) {
          errors.push(`Week ${week.week_number} (build): ${actual} min is above the ${target} min target, cut ${actual - target} min`);
        } else if (actual < target * (1 - tolerance)) {
          errors.push(`Week ${week.week_number} (build): ${actual} min is below the ${target} min target, add ${target - actual} min`);
        }
      } else if (actual > target * (1 + tolerance)) {
        errors.push(`Week ${week.week_number} (${week.kind}): ${actual} min is above the ${target} min target for a lighter week, cut ${actual - target} min`);
      }
    }

    if (week.kind === 'race') {
      const raceDay = days.find((d) => d && week.race_date && d.date === week.race_date);
      const hasRace = (raceDay && raceDay.session_type !== 'rest') || days.some((d) => d && d.session_type === 'race');
      if (!hasRace) {
        errors.push(`Week ${week.week_number}: the race on ${week.race_date} has no session scheduled on that day`);
      }
    }

    if (week.kind === 'taper') {
      if (previousTaperMinutes !== null && actual > previousTaperMinutes) {
        errors.push(`Week ${week.week_number} (taper): volume rose to ${actual} min from ${previousTaperMinutes} min, a taper must fall each week`);
      }
      previousTaperMinutes = actual;
    }
  }

  return { valid: errors.length === 0, errors, weekly };
}

export interface AdjustmentValidationResult {
  accepted: any[];
  rejected: { id?: string; reason: string }[];
}

export interface AdjustmentLimits {
  /** Hard ceiling for one session, from the athlete's tier. */
  maxSessionMinutes?: number;
  /** Largest allowed increase over the prescribed duration, in percent. */
  maxIncreasePct?: number;
}

/**
 * Validate LLM adjustment results against the supplied upcoming sessions.
 * Only adjustments targeting a known upcoming session id, with in-bounds
 * values, are accepted. Rejected adjustments are surfaced for diagnostics.
 */
export function validateAdjustments(
  adjustments: any[],
  upcomingSessions: any[],
  limits: AdjustmentLimits = {},
): AdjustmentValidationResult {
  const byId = new Map((upcomingSessions || []).map((s) => [s.id, s]));
  const validIds = new Set(byId.keys());
  const maxIncreasePct = typeof limits.maxIncreasePct === 'number' ? limits.maxIncreasePct : 40;
  const maxSession = typeof limits.maxSessionMinutes === 'number' ? limits.maxSessionMinutes : MAX_DURATION_MIN;
  const accepted: any[] = [];
  const rejected: { id?: string; reason: string }[] = [];

  for (const adj of adjustments || []) {
    if (!adj || !adj.id) { rejected.push({ reason: 'Missing adjustment id' }); continue; }
    if (!validIds.has(adj.id)) {
      rejected.push({ id: adj.id, reason: 'Session id not among upcoming sessions' });
      continue;
    }
    if (!isValidDuration(adj.new_duration_minutes)) {
      rejected.push({ id: adj.id, reason: `Duration out of bounds: ${adj.new_duration_minutes}` });
      continue;
    }
    if (adj.new_intensity_zone && !isSupportedZone(adj.new_intensity_zone)) {
      rejected.push({ id: adj.id, reason: `Unsupported zone: ${adj.new_intensity_zone}` });
      continue;
    }
    // Clamp the model's number to the session ceiling and the allowed growth band.
    // The LLM proposes a shape; the engine decides how far it may move.
    const prescribed = Number(byId.get(adj.id)?.prescribed_duration_minutes) || 0;
    const ceiling = prescribed > 0
      ? Math.min(maxSession, Math.round(prescribed * (1 + maxIncreasePct / 100)))
      : maxSession;
    accepted.push({
      id: adj.id,
      prescribed_duration_minutes: Math.max(15, Math.min(Math.round(adj.new_duration_minutes), ceiling)),
      prescribed_intensity_zone: adj.new_intensity_zone || undefined,
      rationale_text: typeof adj.rationale === 'string' ? adj.rationale : '',
      status: 'modified',
    });
  }

  return { accepted, rejected };
}