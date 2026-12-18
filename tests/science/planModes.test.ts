import { describe, expect, it } from 'vitest';
import { buildPeriodization, formatPeriodizationTable } from '../../base44/shared/periodization';
import { validatePlanAgainstPeriodization } from '../../base44/shared/planValidation';

const TODAY = '2026-11-30';
const HISTORY = [300, 300, 300, 300];

function planFromSkeleton(skeleton) {
  return {
    plan_title: 'Synthetic block',
    weekly_plans: skeleton.weeks.map((week) => ({
      week_number: week.week_number,
      days: week.days.map((date, i) => ({
        date,
        session_type: i === 0 ? 'rest' : 'easy',
        sport: 'running',
        prescribed_duration_minutes: i === 0 ? 0 : Math.round(week.target_minutes / 6),
        prescribed_intensity_zone: i === 0 ? '' : 'Z2',
      })),
    })),
  };
}

describe('plan modes: general training without a race', () => {
  const block = buildPeriodization({
    today: TODAY,
    mode: 'general',
    tier: 'conservative',
    weeklyMinutesHistory: HISTORY,
  });

  it('builds a fixed block with no race, taper or recovery week', () => {
    expect(block.mode).toBe('general');
    expect(block.horizon_weeks).toBe(6);
    expect(block.weeks.some((w) => w.kind === 'race' || w.kind === 'taper' || w.kind === 'post_race')).toBe(false);
    expect(block.primary_race).toBeNull();
    expect(block.intensity_cap).toBeNull();
    expect(block.return_progression).toEqual([]);
  });

  it('only uses base, build and deload phases, because there is nothing to sharpen for', () => {
    const phases = new Set(block.weeks.map((w) => w.phase));
    expect(phases.has('Peak')).toBe(false);
    expect(phases.has('Taper')).toBe(false);
    expect([...phases].sort()).toEqual(['Base', 'Build', 'Recovery']);
  });

  it('still progresses on the athlete load and deloads on schedule', () => {
    expect(block.weeks[0].target_minutes).toBe(324);
    expect(block.weeks[3].kind).toBe('deload');
  });

  it('honours an explicit block length for a repeating block', () => {
    const eight = buildPeriodization({
      today: TODAY, mode: 'general', tier: 'conservative', weeklyMinutesHistory: HISTORY, blockWeeks: 8,
    });
    expect(eight.horizon_weeks).toBe(8);
    expect(eight.block_weeks).toBe(8);
    expect(eight.weeks).toHaveLength(8);
  });

  it('ignores race goals when the athlete is not planning for a race', () => {
    const withGoals = buildPeriodization({
      today: TODAY,
      mode: 'general',
      tier: 'conservative',
      weeklyMinutesHistory: HISTORY,
      raceGoals: [{ name: 'City 10K', date: '2027-01-09', distance: '10K' }],
    });
    expect(withGoals.weeks.some((w) => w.is_race_week)).toBe(false);
  });
});

describe('plan modes: graded return to training', () => {
  const returning = buildPeriodization({
    today: TODAY,
    mode: 'return_to_training',
    tier: 'conservative',
    weeklyMinutesHistory: HISTORY,
    returnContext: { area: 'Achilles', cleared_to_run: true },
  });

  it('opens at 40% of the pre-injury volume and holds for two weeks', () => {
    expect(returning.mode).toBe('return_to_training');
    expect(returning.weeks[0].target_minutes).toBe(120);
    expect(returning.weeks[1].target_minutes).toBe(120);
    expect(returning.weeks[0].ramp_pct).toBe(0);
    expect(returning.weeks[1].ramp_pct).toBe(0);
  });

  it('steps up one increment at a time with a holding week after every two steps', () => {
    expect(returning.weeks.map((w) => w.target_minutes)).toEqual([120, 120, 132, 145, 145, 160]);
    expect(returning.weeks[4].ramp_pct).toBe(0);
  });

  it('never rises above the pre-injury baseline in the block', () => {
    const long = buildPeriodization({
      today: TODAY,
      mode: 'return_to_training',
      tier: 'conservative',
      weeklyMinutesHistory: HISTORY,
      blockWeeks: 12,
      returnContext: { cleared_to_run: true },
    });
    expect(Math.max(...long.weeks.map((w) => w.target_minutes))).toBeLessThanOrEqual(300);
  });

  it('caps effort to easy for the opening four weeks', () => {
    expect(returning.intensity_cap).toEqual({ until_week: 4, max_zone: 'Z2' });
    expect(returning.weeks.every((w) => w.phase === 'Return')).toBe(true);
  });

  it('publishes the walk/run ladder for every week', () => {
    expect(returning.return_progression).toHaveLength(6);
    expect(returning.return_progression[0].label).toBe('8 x (1 min run / 2 min walk)');
    expect(returning.return_progression[5].label).toBe('2 x (10 min run / 1 min walk)');
    expect(returning.run_allowed).toBe(true);
    expect(formatPeriodizationTable(returning)).toContain('ladder: 8 x (1 min run / 2 min walk)');
    expect(formatPeriodizationTable(returning)).toContain('easy only (max Z2)');
  });

  it('prescribes no running when a return to running is not cleared', () => {
    const notCleared = buildPeriodization({
      today: TODAY,
      mode: 'return_to_training',
      tier: 'conservative',
      weeklyMinutesHistory: HISTORY,
      returnContext: { cleared_to_run: false },
    });
    expect(notCleared.run_allowed).toBe(false);
    expect(notCleared.return_progression[0].label).toBe('8 x (1 min walk / 2 min easy cross-train)');
    expect(notCleared.return_progression.every((r) => r.running === false)).toBe(true);
    expect(notCleared.notes.join(' ')).toContain('No running is prescribed');
  });

  it('treats an unknown clearance as not cleared', () => {
    const unknown = buildPeriodization({
      today: TODAY, mode: 'return_to_training', tier: 'conservative', weeklyMinutesHistory: HISTORY,
    });
    expect(unknown.run_allowed).toBe(false);
  });

  it('rejects any running session when a return to running is not cleared', () => {
    const notCleared = buildPeriodization({
      today: TODAY, mode: 'return_to_training', tier: 'conservative', weeklyMinutesHistory: HISTORY,
      returnContext: { cleared_to_run: false },
    });
    const plan = planFromSkeleton(notCleared);
    plan.weekly_plans[1].days[1].sport = 'running';
    const check = validatePlanAgainstPeriodization(plan, notCleared);
    expect(check.valid).toBe(false);
    expect(check.errors.join(' ')).toContain('running is prescribed');
  });

  it('allows running once clearance is recorded', () => {
    const plan = planFromSkeleton(returning);
    const check = validatePlanAgainstPeriodization(plan, returning);
    expect(check.errors.join(' ')).not.toContain('running is prescribed');
  });

  it('rejects a hard session inside the easy-effort cap', () => {
    const plan = planFromSkeleton(returning);
    plan.weekly_plans[0].days[1].prescribed_intensity_zone = 'Z4';
    const check = validatePlanAgainstPeriodization(plan, returning);
    expect(check.valid).toBe(false);
    expect(check.errors.join(' ')).toContain('easy-effort cap');
  });

  it('allows intensity once the cap has passed', () => {
    const plan = planFromSkeleton(returning);
    plan.weekly_plans[4].days[1].prescribed_intensity_zone = 'Z4';
    plan.weekly_plans[4].days[1].session_type = 'quality';
    const check = validatePlanAgainstPeriodization(plan, returning);
    expect(check.errors.join(' ')).not.toContain('easy-effort cap');
  });
});

describe('plan modes: rolling plans', () => {
  it('states the block length a rolling plan repeats', () => {
    const rolling = buildPeriodization({
      today: TODAY, mode: 'general', tier: 'conservative', weeklyMinutesHistory: HISTORY, blockWeeks: 4,
    });
    expect(rolling.block_weeks).toBe(4);
    expect(rolling.horizon_weeks).toBe(4);
  });

  it('clamps a block length to a usable range', () => {
    const tiny = buildPeriodization({
      today: TODAY, mode: 'general', tier: 'conservative', blockWeeks: 1,
    });
    const huge = buildPeriodization({
      today: TODAY, mode: 'general', tier: 'conservative', blockWeeks: 40,
    });
    expect(tiny.horizon_weeks).toBe(4);
    expect(huge.horizon_weeks).toBe(12);
  });
});