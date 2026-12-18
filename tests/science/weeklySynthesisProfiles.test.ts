// Intelligence-quality audit for the weekly synthesis.
//
// Each case is a realistic athlete shape. The assertions are about proportion and
// honesty, not wording: the synthesis must never compare a running week with
// finished ones, never comment on evidence the athlete does not have, and never
// dress a physiological conclusion up as a measurement.

import { describe, it, expect } from 'vitest';
import {
  addDays,
  buildWeeklyBlock,
  basisAllowed,
  deterministicSynthesis,
  weekWindow,
} from '../../base44/shared/weeklySynthesis.ts';

const WEEK_START = '2026-12-07';
const window = weekWindow(WEEK_START);
const ATHLETE = 'athlete-audit';

const session = (date: string, over: any = {}) => ({
  id: `s-${date}-${over.sport ?? 'running'}-${over.load ?? 50}-${over.minutes ?? 45}`,
  date,
  sport: over.sport ?? 'running',
  duration_minutes: over.minutes ?? 45,
  session_trimp: over.load ?? 50,
  load_source: over.load_source ?? 'stream',
});

const weekOf = (count: number, opts: any = {}) =>
  Array.from({ length: count }, (_, i) =>
    session(window.dates[i % 7], {
      minutes: opts.minutes ?? 50,
      load: opts.load ?? 55,
      sport: opts.sport ?? 'running',
    }),
  );

const history = (weeks: number, opts: any = {}) => {
  const rows: any[] = [];
  for (let w = 1; w <= weeks; w++) {
    const start = addDays(WEEK_START, -7 * w);
    for (let i = 0; i < (opts.perWeek ?? 4); i++) {
      rows.push(
        session(addDays(start, i), {
          minutes: opts.minutes ?? 50,
          load: opts.load ?? 55,
          sport: opts.sport ?? 'running',
        }),
      );
    }
  }
  return rows;
};

const recovery = (readiness: number[], form?: { ctl: number; tsb: number }) =>
  readiness.map((score, i) => ({
    date: window.dates[i],
    readiness_score: score,
    sleep_duration_hours: 7.2,
    hrv: 60,
    resting_hr: 52,
    ...(form ? { calculated_ctl: form.ctl, calculated_atl: form.ctl - form.tsb, calculated_tsb: form.tsb } : {}),
  }));

const block = (over: any = {}) =>
  buildWeeklyBlock({
    athleteId: ATHLETE,
    window,
    reportDate: over.reportDate ?? window.end,
    dateBasis: 'athlete_local',
    tier: over.tier ?? 'conservative',
    sessions: over.sessions ?? [],
    metrics: over.metrics ?? [],
    planSessions: over.planSessions ?? [],
    hasActivePlan: over.hasActivePlan ?? false,
    activePlanTitle: over.activePlanTitle ?? null,
  });

const textOf = (synthesis: any) =>
  [
    synthesis.headline,
    synthesis.narrative,
    synthesis.completed_vs_planned,
    synthesis.load_trend,
    synthesis.recovery_pace,
    ...(synthesis.improving ?? []).map((item: any) => item.text),
    ...(synthesis.attention ?? []).map((item: any) => item.text),
    ...(synthesis.next_week ?? []).map((step: any) => step.action),
  ]
    .filter(Boolean)
    .join(' ');

const CLINICAL = /diagnos|injured|injury|overtrain|burnout|syndrome|deficit|illness/i;

describe('profile: consistent training with improving fitness', () => {
  const b = block({
    sessions: [...history(4, { perWeek: 4, load: 60 }), ...weekOf(4, { load: 66 })],
    metrics: recovery([58, 60, 62, 64, 66, 67, 68]),
  });
  const synthesis = deterministicSynthesis(b);

  it('has a usable baseline and reads the week as steady rather than alarming', () => {
    expect(b.baseline.sufficient).toBe(true);
    expect(b.baseline.delta_load_pct).toBeGreaterThan(0);
    expect(synthesis.load_trend).toContain('against your 4-week average');
    expect(synthesis.attention).toHaveLength(0);
  });

  it('records the rising readiness trend as recorded, not as a physiological claim', () => {
    expect(b.recovery.readiness_trend).toBeGreaterThan(0);
    expect(synthesis.recovery_pace).toContain('rose');
    expect(textOf(synthesis)).not.toMatch(CLINICAL);
  });

  it('recommends holding the pattern rather than adding load', () => {
    expect(synthesis.next_week.length).toBeGreaterThan(0);
    expect(synthesis.next_week[0].action.toLowerCase()).not.toContain('add another');
  });
});

describe('profile: high load with declining recovery', () => {
  const b = block({
    sessions: [...history(4, { perWeek: 4, load: 55 }), ...weekOf(5, { load: 90 })],
    metrics: recovery([70, 66, 62, 58, 54, 50, 46], { ctl: 62, tsb: -26 }),
  });
  const synthesis = deterministicSynthesis(b);

  it('reads the fall in readiness and the fatigued form state from the block', () => {
    expect(b.recovery.readiness_trend).toBeLessThan(0);
    expect(b.load_state.form_state).toBe('fatigued');
    expect(synthesis.recovery_pace).toContain('fell');
  });

  it('puts recovery first and caps the week at two proportionate steps', () => {
    expect(synthesis.next_week.length).toBeLessThanOrEqual(2);
    expect(synthesis.next_week[0].action).toMatch(/easy/i);
    expect(synthesis.next_week[0].basis).toBe('load_state.form_state');
  });

  it('never states a diagnosis or a predicted injury', () => {
    expect(textOf(synthesis)).not.toMatch(CLINICAL);
  });
});

describe('profile: inconsistent training', () => {
  const b = block({
    sessions: [...history(2, { perWeek: 3, load: 55 }), ...weekOf(2, { load: 50 })],
    metrics: recovery([60, 62, 58, 61, 59, 63, 60]),
  });
  const synthesis = deterministicSynthesis(b);

  it('withholds the comparison when only two of four weeks hold training', () => {
    expect(b.baseline.sufficient).toBe(false);
    expect(synthesis.load_trend).toContain('is not compared');
    expect(synthesis.load_trend).not.toContain('per week');
  });

  it('asks for more recording rather than inventing a trend', () => {
    expect(synthesis.next_week.some((step: any) => /recording/i.test(step.action))).toBe(true);
  });
});

describe('profile: returning after a break', () => {
  const b = block({
    sessions: weekOf(2, { load: 40 }),
    metrics: recovery([52, 54, 56]),
  });
  const synthesis = deterministicSynthesis(b);

  it('names the missing history instead of comparing to it', () => {
    expect(b.baseline.weeks_with_data).toBe(0);
    expect(b.evidence_gaps.some((gap: string) => gap.includes('Only 0 of the previous 4 weeks'))).toBe(true);
    expect(synthesis.load_trend).toContain('is not compared');
  });
});

describe('profile: low training volume', () => {
  const b = block({
    sessions: [...history(4, { perWeek: 4, load: 55 }), session(window.dates[1], { minutes: 20, load: 15 })],
    metrics: recovery([60, 61, 62, 63, 64, 65, 66]),
  });
  const synthesis = deterministicSynthesis(b);

  it('states the shortfall plainly without prescribing a jump', () => {
    expect(b.baseline.delta_load_pct).toBeLessThan(-50);
    expect(synthesis.load_trend).toContain('against your 4-week average');
    expect(textOf(synthesis)).not.toMatch(/double|increase your|ramp up/i);
  });
});

describe('profile: missing recovery data', () => {
  const b = block({ sessions: weekOf(3, { load: 55 }), metrics: [] });
  const synthesis = deterministicSynthesis(b);

  it('says recovery cannot be assessed and refuses recovery claims', () => {
    expect(b.recovery.available).toBe(false);
    expect(synthesis.recovery_pace).toContain('cannot be assessed');
    expect(basisAllowed('recovery.readiness_avg', b)).toBe(false);
    expect(synthesis.next_week.some((step: any) => /sleep|HRV|resting/i.test(step.action))).toBe(true);
  });
});

describe('profile: incomplete training history', () => {
  const b = block({
    sessions: [...history(1, { perWeek: 3, load: 55 }), ...weekOf(3, { load: 55 })],
    metrics: recovery([60, 60, 60, 60, 60, 60, 60]),
  });
  const synthesis = deterministicSynthesis(b);

  it('withholds week-on-week comparison', () => {
    expect(b.baseline.weeks_with_data).toBe(1);
    expect(b.baseline.sufficient).toBe(false);
    expect(b.evidence_gaps.some((gap: string) => gap.includes('week-on-week comparison is withheld'))).toBe(true);
    expect(synthesis.load_trend).not.toContain('against your 4-week average');
  });
});

describe('profile: no scheduled plan', () => {
  it('distinguishes an active plan with nothing scheduled from no plan at all', () => {
    const noPlan = deterministicSynthesis(block({ sessions: weekOf(3, { load: 55 }) }));
    expect(noPlan.completed_vs_planned).toContain('No training plan is active');

    const unscheduled = deterministicSynthesis(
      block({ sessions: weekOf(3, { load: 55 }), hasActivePlan: true, activePlanTitle: 'Return to running' }),
    );
    expect(unscheduled.completed_vs_planned).toContain('active plan has no sessions scheduled');
    expect(unscheduled.next_week.some((step: any) => /calendar/i.test(step.action))).toBe(true);
  });
});

describe('profile: mixed running, cycling and swimming', () => {
  const b = block({
    sessions: [
      ...history(4, { perWeek: 3, load: 50 }),
      session(window.dates[0], { sport: 'running', load: 70 }),
      session(window.dates[2], { sport: 'cycling', load: 60 }),
      session(window.dates[4], { sport: 'swimming', load: 40 }),
    ],
    metrics: recovery([60, 60, 60, 60, 60, 60, 60]),
  });
  const synthesis = deterministicSynthesis(b);

  it('keeps every sport in the totals and in the biggest-load list', () => {
    expect(b.totals.by_sport.map((row: any) => row.sport).sort()).toEqual(['cycling', 'running', 'swimming']);
    expect(new Set(b.top_sessions.map((row: any) => row.sport)).size).toBe(3);
  });

  it('does not reduce a mixed week to a single sport', () => {
    expect(synthesis.headline).toContain('3 sessions');
    expect(textOf(synthesis)).not.toMatch(/only running|running-only/i);
  });
});

describe('a running week is never compared like a finished one', () => {
  const running = block({
    reportDate: '2026-12-09',
    sessions: [...history(4, { perWeek: 4, load: 55 }), ...weekOf(2, { load: 60 })],
    metrics: recovery([60, 60, 60]),
  });
  const synthesis = deterministicSynthesis(running);

  it('uses the per-day baseline and says so', () => {
    expect(running.week.partial).toBe(true);
    expect(synthesis.load_trend).toContain('per day');
    expect(synthesis.load_trend).not.toContain('per week');
    expect(synthesis.headline).toContain('so far this week');
  });

  it('rejects a whole-week baseline claim from the model', () => {
    expect(basisAllowed('baseline.delta_load_pct', running)).toBe(false);
    expect(basisAllowed('baseline.delta_load_per_day_pct', running)).toBe(true);
  });
});

describe('every profile names the evidence behind its steps', () => {
  const profiles = [
    block({ sessions: weekOf(4, { load: 60 }), metrics: recovery([60, 60, 60, 60, 60, 60, 60]) }),
    block({ sessions: weekOf(1, { load: 20 }), metrics: [] }),
    block({ sessions: weekOf(5, { load: 95 }), metrics: recovery([50, 48, 46, 44, 42, 40, 38], { ctl: 70, tsb: -30 }) }),
  ];

  it('gives every step a basis and a kind', () => {
    for (const b of profiles) {
      const synthesis = deterministicSynthesis(b);
      for (const step of synthesis.next_week) {
        expect(typeof step.basis).toBe('string');
        expect(step.basis.length).toBeGreaterThan(0);
        expect(['observation', 'inference']).toContain(step.kind);
      }
    }
  });

  it('keeps every deterministic sentence free of clinical claims', () => {
    for (const b of profiles) {
      expect(textOf(deterministicSynthesis(b))).not.toMatch(CLINICAL);
    }
  });
});