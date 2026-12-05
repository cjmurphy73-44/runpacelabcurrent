import { describe, expect, it } from 'vitest';
import {
  buildPeriodization,
  estimateBaselineWeeklyMinutes,
  formatPeriodizationTable,
  rampGate,
  sessionCeilingForTier,
} from '../../base44/shared/periodization';
import { validateAdjustments, validatePlanAgainstPeriodization } from '../../base44/shared/planValidation';

const TODAY = '2026-11-30';

describe('periodization: baseline', () => {
  it('averages the most recent trained weeks and ignores empty ones', () => {
    expect(estimateBaselineWeeklyMinutes([200, 0, 300, 400], 'intermediate')).toEqual({ minutes: 300, weeks: 3 });
  });

  it('falls back to the tier baseline with no history', () => {
    expect(estimateBaselineWeeklyMinutes([], 'conservative')).toEqual({ minutes: 180, weeks: 0 });
    expect(estimateBaselineWeeklyMinutes(null, 'aggressive')).toEqual({ minutes: 300, weeks: 0 });
  });
});

describe('periodization: ramp gate', () => {
  it('holds the ramp flat when readiness is poor', () => {
    const gate = rampGate({ readinessScore: 35 });
    expect(gate.factor).toBe(0);
    expect(gate.reasons.join(' ')).toContain('readiness');
  });

  it('halves the ramp on a caution acute:chronic ratio', () => {
    expect(rampGate({ acwr: 1.2 }).factor).toBe(0.5);
    expect(rampGate({ acwr: 1.4 }).factor).toBe(0);
  });

  it('leaves a healthy athlete ungated', () => {
    expect(rampGate({ readinessScore: 72, acwr: 0.95, currentTsb: 2 }).factor).toBe(1);
  });
});

describe('periodization: block structure', () => {
  const general = buildPeriodization({
    today: TODAY,
    raceGoals: [],
    tier: 'conservative',
    weeklyMinutesHistory: [300, 300, 300, 300],
  });

  it('runs a general block of six weeks', () => {
    expect(general.horizon_weeks).toBe(6);
    expect(general.weeks).toHaveLength(6);
    expect(general.weeks[0].start_date).toBe(TODAY);
    expect(general.weeks[0].days).toHaveLength(7);
  });

  it('grows volume at the capped rate and deloads every fourth week', () => {
    expect(general.weeks[0].target_minutes).toBe(324);
    expect(general.weeks[1].target_minutes).toBe(350);
    expect(general.weeks[2].target_minutes).toBe(378);
    expect(general.weeks[3].kind).toBe('deload');
    expect(general.weeks[3].target_minutes).toBe(265);
    // The deload does not reset the ramp: the next build week resumes from the pre-deload load.
    expect(general.weeks[4].target_minutes).toBe(408);
  });

  it('holds volume flat when the athlete is not absorbing load', () => {
    const gated = buildPeriodization({
      today: TODAY,
      raceGoals: [],
      tier: 'intermediate',
      weeklyMinutesHistory: [300, 300, 300, 300],
      readinessScore: 33,
    });
    expect(gated.guardrails.ramp_cap_pct).toBe(0);
    expect(gated.weeks[0].target_minutes).toBe(300);
    expect(gated.weeks[1].target_minutes).toBe(300);
    expect(gated.notes.join(' ')).toContain('held flat');
  });
});

describe('periodization: race blocks', () => {
  const halfMarathon = buildPeriodization({
    today: TODAY,
    raceGoals: [{ name: 'City Half', date: '2027-01-25', distance: 'Half Marathon' }],
    tier: 'intermediate',
    weeklyMinutesHistory: [240, 240, 240, 240],
  });

  it('caps the horizon at the distance class and keeps the race week', () => {
    expect(halfMarathon.distance_class).toBe('half');
    expect(halfMarathon.horizon_weeks).toBe(10);
    const raceWeek = halfMarathon.weeks.find((w) => w.is_race_week);
    expect(raceWeek).toBeTruthy();
    expect(raceWeek.race_date).toBe('2027-01-25');
    expect(raceWeek.phase).toBe('Race week');
  });

  it('tapers across two weeks and keeps the race week lightest', () => {
    const taper = halfMarathon.weeks.filter((w) => w.kind === 'taper');
    expect(taper).toHaveLength(2);
    expect(taper[0].target_minutes).toBeGreaterThan(taper[1].target_minutes);
    const raceWeek = halfMarathon.weeks.find((w) => w.kind === 'race');
    expect(raceWeek.target_minutes).toBeLessThan(taper[1].target_minutes);
    expect(taper[0].phase).toBe('Taper');
  });

  it('schedules a recovery week after the race', () => {
    const raceIdx = halfMarathon.weeks.findIndex((w) => w.kind === 'race');
    const after = halfMarathon.weeks[raceIdx + 1];
    expect(after.kind).toBe('post_race');
    expect(after.deload).toBe(true);
  });

  it('caps the horizon when the goal is beyond the distance cap', () => {
    const far = buildPeriodization({
      today: TODAY,
      raceGoals: [{ name: 'Autumn Marathon', date: '2027-04-12', distance: 'Marathon' }],
      tier: 'intermediate',
    });
    expect(far.horizon_weeks).toBe(12);
    expect(far.weeks.some((w) => w.is_race_week)).toBe(false);
    expect(far.notes.join(' ')).toContain('Horizon capped');
  });

  it('renders a constraint table the prompt can use', () => {
    const table = formatPeriodizationTable(halfMarathon);
    expect(table.split('\n')).toHaveLength(10);
    expect(table).toContain('Week 9');
    expect(table).toContain('race 2027-01-25');
  });
});

describe('periodization: plan validation', () => {
  const skeleton = buildPeriodization({
    today: TODAY,
    raceGoals: [],
    tier: 'conservative',
    weeklyMinutesHistory: [300, 300, 300, 300],
  });

  const planFromSkeleton = () => ({
    plan_title: 'Synthetic block',
    weekly_plans: skeleton.weeks.map((week) => ({
      week_number: week.week_number,
      days: week.days.map((date, i) => ({
        date,
        session_type: i === 0 ? 'rest' : 'easy',
        sport: 'running',
        prescribed_duration_minutes: i === 0 ? 0 : Math.round(week.target_minutes / 6),
      })),
    })),
  });

  it('accepts a plan that lands on its weekly targets', () => {
    const check = validatePlanAgainstPeriodization(planFromSkeleton(), skeleton);
    expect(check.errors).toEqual([]);
    expect(check.valid).toBe(true);
  });

  it('rejects a plan that overloads a build week', () => {
    const plan = planFromSkeleton();
    plan.weekly_plans[0].days[1].prescribed_duration_minutes = 200;
    const check = validatePlanAgainstPeriodization(plan, skeleton);
    expect(check.valid).toBe(false);
    expect(check.errors.join(' ')).toContain('above the');
  });

  it('rejects a session above the tier ceiling', () => {
    const plan = planFromSkeleton();
    plan.weekly_plans[1].days[2].prescribed_duration_minutes = 400;
    const check = validatePlanAgainstPeriodization(plan, skeleton);
    expect(check.errors.join(' ')).toContain('session ceiling');
  });

  it('rejects a deload week that is not lighter', () => {
    const plan = planFromSkeleton();
    const deload = plan.weekly_plans.find((w) => w.week_number === 4);
    deload.days[1].prescribed_duration_minutes = 200;
    const check = validatePlanAgainstPeriodization(plan, skeleton);
    expect(check.errors.join(' ')).toContain('lighter week');
  });

  it('rejects a race week with no race on the day', () => {
    const withRace = buildPeriodization({
      today: TODAY,
      raceGoals: [{ name: 'Parkrun', date: '2027-01-09', distance: '5K' }],
      tier: 'intermediate',
      weeklyMinutesHistory: [240, 240, 240, 240],
    });
    const plan = {
      plan_title: 'Race block',
      weekly_plans: withRace.weeks.map((week) => ({
        week_number: week.week_number,
        days: week.days.map((date, i) => {
          // The race day is left as a rest day, so the validator must flag it.
          const rest = i === 0 || date === week.race_date;
          return {
            date,
            session_type: rest ? 'rest' : 'easy',
            sport: 'running',
            prescribed_duration_minutes: rest ? 0 : Math.round(week.target_minutes / 6),
          };
        }),
      })),
    };
    const check = validatePlanAgainstPeriodization(plan, withRace);
    expect(check.errors.join(' ')).toContain('no session scheduled on that day');
  });
});

describe('adaptive adjustments: clamping', () => {
  const sessions = [{ id: 'a', prescribed_duration_minutes: 60, prescribed_intensity_zone: 'Z2' }];

  it('clamps an increase to the allowed growth band', () => {
    const result = validateAdjustments(
      [{ id: 'a', new_duration_minutes: 200, new_intensity_zone: 'Z4', rationale: 'fresh' }],
      sessions,
      { maxSessionMinutes: 120, maxIncreasePct: 40 },
    );
    expect(result.accepted).toHaveLength(1);
    expect(result.accepted[0].prescribed_duration_minutes).toBe(84);
  });

  it('honours a smaller session ceiling', () => {
    const result = validateAdjustments(
      [{ id: 'a', new_duration_minutes: 200, rationale: 'fresh' }],
      sessions,
      { maxSessionMinutes: 70, maxIncreasePct: 40 },
    );
    expect(result.accepted[0].prescribed_duration_minutes).toBe(70);
  });

  it('never raises a reduction', () => {
    const result = validateAdjustments(
      [{ id: 'a', new_duration_minutes: 30, rationale: 'fatigued' }],
      sessions,
      { maxSessionMinutes: 120, maxIncreasePct: 40 },
    );
    expect(result.accepted[0].prescribed_duration_minutes).toBe(30);
  });

  it('exposes tier ceilings', () => {
    expect(sessionCeilingForTier('conservative').max_session_minutes).toBe(120);
    expect(sessionCeilingForTier('aggressive').max_session_minutes).toBe(180);
    expect(sessionCeilingForTier(null).max_session_minutes).toBe(120);
  });
});