import { describe, it, expect } from 'vitest';
import {
  WEEK_DAYS,
  addDays,
  basisAllowed,
  buildSynthesisPrompt,
  buildWeeklyBlock,
  deterministicSections,
  deterministicSynthesis,
  isCalendarDate,
  mergeSynthesis,
  resolveReportDate,
  screenSynthesis,
  shouldReuseStored,
  synthesisWeekKey,
  weekStartOf,
  weekWindow,
} from '../../base44/shared/weeklySynthesis.ts';

const WEEK_START = '2026-12-07';
const window = weekWindow(WEEK_START);
const REPORT_DATE = '2026-12-09';
const ATHLETE = 'athlete-1';

const session = (over: any = {}) => ({
  id: over.id ?? `s-${over.date}-${over.sport ?? 'running'}`,
  athlete_id: ATHLETE,
  date: over.date,
  sport: over.sport ?? 'running',
  duration_minutes: over.minutes ?? 45,
  session_trimp: over.load ?? 50,
  load_source: over.load_source ?? 'stream',
  distance_km: over.distance_km ?? 8,
  ...(over.plan_id ? { training_plan_session_id: over.plan_id } : {}),
});

const weekSessions = () => [
  session({ id: 'w1', date: '2026-12-07', minutes: 45, load: 50, load_source: 'stream' }),
  session({ id: 'w2', date: '2026-12-08', sport: 'cycling', minutes: 60, load: 70, load_source: 'summary' }),
  session({ id: 'w3', date: '2026-12-09', minutes: 30, load: 30, load_source: 'stream' }),
];

// One recorded session in each of the four weeks before the report week.
const baselineWeeks = () => [
  '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30',
].map((date, index) => session({ id: `b${index}`, date, minutes: 60, load: 60 }));

const metrics = () => [
  { date: '2026-12-07', readiness_score: 60, sleep_duration_hours: 7.5, calculated_ctl: 44, calculated_atl: 52, calculated_tsb: -8 },
  { date: '2026-12-08', readiness_score: 58, calculated_ctl: 45, calculated_atl: 55, calculated_tsb: -10 },
  { date: '2026-12-09', readiness_score: 55, calculated_ctl: 45, calculated_atl: 55, calculated_tsb: -10 },
];

const blockFor = (over: any = {}) =>
  buildWeeklyBlock({
    athleteId: ATHLETE,
    window,
    reportDate: over.reportDate ?? REPORT_DATE,
    dateBasis: 'athlete_local',
    tier: 'conservative',
    sessions: over.sessions ?? weekSessions(),
    metrics: over.metrics ?? metrics(),
    planSessions: over.planSessions ?? [],
  });

describe('week boundaries', () => {
  it('uses a Monday start for every day of the week', () => {
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07');
    expect(weekStartOf('2026-12-09')).toBe('2026-12-07');
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07');
  });

  it('crosses a year boundary without drifting', () => {
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28');
    expect(weekWindow('2026-12-28').end).toBe('2027-01-03');
  });

  it('returns seven consecutive dates', () => {
    const w = weekWindow('2026-12-07');
    expect(w.dates).toHaveLength(WEEK_DAYS);
    expect(w.end).toBe('2026-12-13');
    expect(addDays(w.start, 6)).toBe(w.end);
  });

  it('rejects impossible calendar dates', () => {
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isCalendarDate('2026-12-09')).toBe(true);
    expect(isCalendarDate('9 Dec 2026')).toBe(false);
  });
});

describe('resolveReportDate', () => {
  const now = Date.parse('2026-12-09T02:00:00Z');

  it('accepts the athlete local date when it is close to the server date', () => {
    expect(resolveReportDate('2026-12-09', now)).toEqual({ date: '2026-12-09', basis: 'athlete_local' });
    expect(resolveReportDate('2026-12-10', now)).toEqual({ date: '2026-12-10', basis: 'athlete_local' });
  });

  it('falls back to the server date for a missing or distant client date', () => {
    expect(resolveReportDate(undefined, now)).toEqual({ date: '2026-12-09', basis: 'server_utc' });
    expect(resolveReportDate('not-a-date', now)).toEqual({ date: '2026-12-09', basis: 'server_utc' });
    expect(resolveReportDate('2026-12-20', now)).toEqual({ date: '2026-12-09', basis: 'server_utc' });
  });
});

describe('weekly block totals', () => {
  const block = blockFor();

  it('sums sessions, minutes, distance and load from stored values', () => {
    expect(block.totals.sessions).toBe(3);
    expect(block.totals.minutes).toBe(135);
    expect(block.totals.load).toBe(150);
    expect(block.totals.distance_km).toBe(24);
  });

  it('separates measured load from estimated load', () => {
    expect(block.totals.verified_load_share_pct).toBe(53);
    expect(block.evidence_gaps.some((gap: string) => gap.includes('estimated from session averages'))).toBe(true);
  });

  it('names the sessions that carried the most load', () => {
    expect(block.top_sessions).toHaveLength(3);
    expect(block.top_sessions[0]).toMatchObject({ sport: 'cycling', load: 70, share_pct: 47, measured: false });
  });

  it('marks an in-progress week and counts elapsed days', () => {
    expect(block.week.partial).toBe(true);
    expect(block.week.days_elapsed).toBe(3);
    expect(block.evidence_gaps[0]).toContain('in progress');
  });
});

describe('four-week baseline', () => {
  it('compares against the prior four weeks when they hold enough training', () => {
    const block = blockFor({ sessions: [...weekSessions(), ...baselineWeeks()] });
    expect(block.baseline.sufficient).toBe(true);
    expect(block.baseline.weeks_with_data).toBe(4);
    expect(block.baseline.minutes_per_week).toBe(60);
    expect(block.baseline.delta_load_pct).toBe(150);
    expect(block.baseline.delta_minutes_pct).toBe(125);
  });

  it('withholds the comparison when too few prior weeks hold training', () => {
    const block = blockFor({ sessions: [...weekSessions(), session({ id: 'only', date: '2026-11-30', minutes: 60, load: 60 })] });
    expect(block.baseline.sufficient).toBe(false);
    expect(block.baseline.delta_load_pct).toBeNull();
    expect(block.baseline.delta_minutes_pct).toBeNull();
    expect(block.evidence_gaps.some((gap: string) => gap.includes('week-on-week comparison is withheld'))).toBe(true);
    expect(deterministicSections(block).load_trend).toContain('is not compared');
  });
});

describe('plan comparison', () => {
  it('counts completed, skipped and changed planned sessions', () => {
    const block = blockFor({
      planSessions: [
        { date: '2026-12-07', status: 'completed' },
        { date: '2026-12-08', status: 'completed' },
        { date: '2026-12-09', status: 'modified' },
      ],
    });
    expect(block.plan.available).toBe(true);
    expect(block.plan.completed).toBe(2);
    expect(block.plan.modified).toBe(1);
    expect(block.plan.completion_pct).toBe(67);
    expect(deterministicSections(block).completed_vs_planned).toContain('changed during the week');
  });

  it('states that completion is not assessed when no plan exists', () => {
    const block = blockFor();
    expect(block.plan.available).toBe(false);
    expect(deterministicSections(block).completed_vs_planned).toContain('not assessed');
    expect(screenSynthesis({ completed_vs_planned: 'You completed most of your plan.' }, block).completed_vs_planned).toBeNull();
  });
});

describe('recovery evidence', () => {
  it('summarises recorded recovery and load state', () => {
    const block = blockFor();
    expect(block.recovery.available).toBe(true);
    expect(block.recovery.days_with_data).toBe(3);
    expect(block.recovery.readiness_avg).toBe(58);
    expect(block.recovery.readiness_trend).toBeNull();
    expect(block.load_state).toMatchObject({ available: true, tsb: -10, form_state: 'neutral' });
  });

  it('withholds recovery commentary when nothing was recorded', () => {
    const block = blockFor({ metrics: [] });
    expect(block.recovery.available).toBe(false);
    expect(deterministicSections(block).recovery_pace).toContain('cannot be assessed');
    expect(screenSynthesis({ recovery_pace: 'Recovery kept pace with training.' }, block).recovery_pace).toBeNull();
    expect(basisAllowed('recovery.readiness_avg', block)).toBe(false);
  });
});

describe('evidence gate', () => {
  it('only allows bases that name a real block field', () => {
    const block = blockFor({ sessions: [...weekSessions(), ...baselineWeeks()] });
    expect(basisAllowed('totals.load', block)).toBe(true);
    expect(basisAllowed('baseline.delta_load_per_day_pct', block)).toBe(true);
    expect(basisAllowed('population.norms', block)).toBe(false);
    expect(basisAllowed(null, block)).toBe(false);
  });

  it('refuses a whole-week baseline claim while the week is still running', () => {
    const running = blockFor({ sessions: [...weekSessions(), ...baselineWeeks()] });
    expect(running.week.partial).toBe(true);
    expect(basisAllowed('baseline.delta_load_pct', running)).toBe(false);
    expect(basisAllowed('baseline.delta_minutes_pct', running)).toBe(false);
    expect(basisAllowed('baseline.delta_load_per_day_pct', running)).toBe(true);

    const closed = blockFor({ reportDate: window.end, sessions: [...weekSessions(), ...baselineWeeks()] });
    expect(closed.week.partial).toBe(false);
    expect(basisAllowed('baseline.delta_load_pct', closed)).toBe(true);
  });

  it('drops claims whose evidence is not available', () => {
    const block = blockFor();
    const screened = screenSynthesis(
      {
        improving: [
          { text: 'Load was mostly measured.', basis: 'totals.verified_load_share_pct' },
          { text: 'Baseline is trending up.', basis: 'baseline.delta_load_pct' },
          { text: 'Aerobic fitness is elite.', basis: 'unknown.field' },
        ],
        next_week: [
          { action: 'Keep the next quality session controlled.', basis: 'recovery.readiness_trend', kind: 'inference' },
          { action: 'Hold volume steady.', basis: 'baseline.delta_load_pct' },
        ],
      },
      block,
    );
    expect(screened.improving).toHaveLength(1);
    expect(screened.improving[0].basis).toBe('totals.verified_load_share_pct');
    expect(screened.next_week).toHaveLength(1);
    expect(screened.next_week[0].basis).toBe('recovery.readiness_trend');
  });

  it('keeps baseline claims when the baseline is sufficient and the week has closed', () => {
    const block = blockFor({ reportDate: window.end, sessions: [...weekSessions(), ...baselineWeeks()] });
    const screened = screenSynthesis(
      { next_week: [{ action: 'Hold volume steady.', basis: 'baseline.delta_load_pct', kind: 'observation' }] },
      block,
    );
    expect(screened.next_week).toHaveLength(1);
    expect(screened.next_week[0].kind).toBe('observation');
  });

  it('defaults an unlabelled step to inference', () => {
    const block = blockFor();
    const screened = screenSynthesis(
      { next_week: [{ action: 'Keep the long run easy.', basis: 'totals.minutes' }] },
      block,
    );
    expect(screened.next_week[0].kind).toBe('inference');
  });

  it('falls back to the deterministic synthesis when nothing survives screening', () => {
    const block = blockFor();
    const merged = mergeSynthesis(block, { headline: null, narrative: null, improving: [], next_week: [] });
    expect(merged.source).toBe('deterministic');
    expect(merged.headline).toContain('3 sessions');
    expect(merged.narrative.length).toBeGreaterThan(0);
  });

  it('marks a screened model answer as the source', () => {
    const block = blockFor();
    const merged = mergeSynthesis(block, { headline: 'Load rose while readiness eased.' });
    expect(merged.source).toBe('llm_screened');
    expect(merged.headline).toBe('Load rose while readiness eased.');
  });
});

describe('duplicate weekly summaries', () => {
  it('keys one summary per athlete and week', () => {
    expect(synthesisWeekKey(ATHLETE, WEEK_START)).toBe(`${ATHLETE}:${WEEK_START}`);
  });

  it('reuses a stored complete or insufficient week unless a rebuild is asked for', () => {
    expect(shouldReuseStored({ status: 'complete' }, false)).toBe(true);
    expect(shouldReuseStored({ status: 'insufficient' }, false)).toBe(true);
    expect(shouldReuseStored({ status: 'complete' }, true)).toBe(false);
    expect(shouldReuseStored({ status: 'pending' }, false)).toBe(false);
    expect(shouldReuseStored(null, false)).toBe(false);
  });
});

describe('prompt and empty weeks', () => {
  it('passes only the computed block to the model', () => {
    const prompt = buildSynthesisPrompt(blockFor());
    expect(prompt).toContain('OBSERVATIONS:');
    expect(prompt).toContain('"verified_load_share_pct"');
    expect(prompt).not.toContain('athlete-1');
  });

  it('describes an empty week without inventing activity', () => {
    const block = blockFor({ sessions: [], metrics: [] });
    const synthesis = deterministicSynthesis(block);
    expect(synthesis.headline).toContain('No workouts');
    expect(block.evidence_gaps.some((gap: string) => gap.includes('No workouts are recorded'))).toBe(true);
  });
});