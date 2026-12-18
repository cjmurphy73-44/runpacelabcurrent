import { describe, it, expect } from 'vitest';
import {
  basisLabel,
  presentWeeklySynthesis,
  sampleChips,
  selectWeekRecord,
  todayLocalISO,
  weekRangeLabel,
  weekStartOf,
  weekWindow,
} from '../weeklySynthesis';

const ATHLETE = 'athlete-1';
const WEEK_START = '2026-12-07';

const record = (over = {}) => ({
  id: 'r1',
  athlete_id: ATHLETE,
  week_start: WEEK_START,
  week_end: '2026-12-13',
  status: 'complete',
  headline: 'Load rose while readiness eased.',
  narrative: 'Volume climbed against your four-week baseline. Readiness eased across the week.',
  completed_vs_planned: '2 of 3 planned sessions completed.',
  load_trend: 'Weekly load is +150% against your 4-week average.',
  recovery_pace: 'Readiness averaged 58 across 3 days.',
  improving: [{ text: 'Measured load covered most of the week.', basis: 'totals.verified_load_share_pct' }],
  attention: [{ text: 'Only 53% of load was measured.', basis: 'totals.verified_load_share_pct' }],
  next_week: [
    { action: 'Keep the next quality session controlled.', basis: 'recovery.readiness_trend', kind: 'inference' },
  ],
  top_sessions: [{ session_id: 'w2', date: '2026-12-08', sport: 'cycling', load: 70, share_pct: 47, measured: false }],
  evidence_gaps: ['This week is in progress (day 3 of 7); totals are partial.'],
  sample: {
    sessions: 3, minutes: 135, load: 150, verified_load_share_pct: 53,
    baseline_weeks_with_data: 4, baseline_sufficient: true, recovery_days: 3,
    plan_available: true, week_partial: true, days_elapsed: 3,
  },
  source: 'llm_screened',
  generated_at: '2026-12-09T08:00:00.000Z',
  ...over,
});

describe('local week window', () => {
  it('uses the athlete clock, not UTC', () => {
    expect(todayLocalISO(new Date(2026, 11, 13, 23, 30))).toBe('2026-12-13');
    expect(todayLocalISO(new Date(2026, 11, 14, 0, 30))).toBe('2026-12-14');
  });

  it('moves to the new week at local midnight on Monday', () => {
    expect(weekStartOf(todayLocalISO(new Date(2026, 11, 13, 23, 59)))).toBe('2026-12-07');
    expect(weekStartOf(todayLocalISO(new Date(2026, 11, 14, 0, 1)))).toBe('2026-12-14');
  });

  it('builds a seven day window', () => {
    const window = weekWindow(WEEK_START);
    expect(window.end).toBe('2026-12-13');
    expect(window.dates).toHaveLength(7);
  });

  it('labels ranges within and across months and years', () => {
    expect(weekRangeLabel('2026-12-07', '2026-12-13')).toBe('7-13 Dec 2026');
    expect(weekRangeLabel('2026-11-30', '2026-12-06')).toBe('30 Nov - 6 Dec 2026');
    expect(weekRangeLabel('2026-12-28', '2027-01-03')).toBe('28 Dec 2026 - 3 Jan 2027');
    expect(weekRangeLabel('bad', '2026-12-13')).toBe('');
  });
});

describe('one summary per week', () => {
  it('keeps the newest record when duplicates exist', () => {
    const older = record({ id: 'old', generated_at: '2026-12-09T06:00:00.000Z' });
    const newer = record({ id: 'new', generated_at: '2026-12-09T09:00:00.000Z' });
    expect(selectWeekRecord([older, newer], ATHLETE, WEEK_START).id).toBe('new');
  });

  it('ignores other weeks and other athletes', () => {
    const otherWeek = record({ id: 'w2', week_start: '2026-11-30' });
    const otherAthlete = record({ id: 'a2', athlete_id: 'athlete-2' });
    expect(selectWeekRecord([otherWeek, otherAthlete], ATHLETE, WEEK_START)).toBeNull();
    expect(selectWeekRecord(null, ATHLETE, WEEK_START)).toBeNull();
  });
});

describe('presentation states', () => {
  it('reports a missing week before anything is built', () => {
    const view = presentWeeklySynthesis(null);
    expect(view.state).toBe('missing');
    expect(view.sections).toHaveLength(0);
  });

  it('presents a complete week with its three sections and evidence', () => {
    const view = presentWeeklySynthesis(record());
    expect(view.state).toBe('complete');
    expect(view.sections.map((section) => section.key)).toEqual([
      'completed_vs_planned', 'load_trend', 'recovery_pace',
    ]);
    expect(view.sections[1].label).toBe('Training load');
    expect(view.nextWeek[0]).toMatchObject({ kind: 'inference', basisLabel: 'Recorded recovery' });
    expect(view.attention[0].basisLabel).toBe('Week totals');
    expect(view.partial).toBe(true);
    expect(view.rangeLabel).toBe('7-13 Dec 2026');
  });

  it('drops empty sections instead of rendering blanks', () => {
    const view = presentWeeklySynthesis(record({ load_trend: '   ' }));
    expect(view.sections.map((section) => section.key)).not.toContain('load_trend');
  });

  it('renders an older prose-only record without structured fields', () => {
    const view = presentWeeklySynthesis({ status: 'complete', headline: 'Steady week.', narrative: 'Prose only.' });
    expect(view.state).toBe('complete');
    expect(view.sections).toHaveLength(0);
    expect(view.improving).toHaveLength(0);
    expect(view.headline).toBe('Steady week.');
  });

  it('reports an insufficient week and a pending week distinctly', () => {
    expect(presentWeeklySynthesis(record({ status: 'insufficient' })).state).toBe('insufficient');
    expect(presentWeeklySynthesis(record({ status: 'pending' })).state).toBe('pending');
  });

  it('defaults an unlabelled step to inference', () => {
    const view = presentWeeklySynthesis(record({ next_week: [{ action: 'Hold volume.', basis: 'baseline.delta_load_pct' }] }));
    expect(view.nextWeek[0].kind).toBe('inference');
    expect(view.nextWeek[0].basisLabel).toBe('4-week baseline');
  });
});

describe('sample sufficiency chips', () => {
  it('states the sample behind a complete week', () => {
    const chips = sampleChips(record());
    expect(chips).toContain('3 sessions, 2.3h');
    expect(chips).toContain('150 load, 53% measured');
    expect(chips).toContain('4 of 4 weeks of baseline');
    expect(chips).toContain('Recovery on 3 of 7 days');
    expect(chips).toContain('Plan linked');
    expect(chips).toContain('Week in progress, day 3 of 7');
  });

  it('says when the baseline was withheld', () => {
    const chips = sampleChips(record({
      sample: { sessions: 2, minutes: 60, load: 40, verified_load_share_pct: 100, baseline_weeks_with_data: 1, baseline_sufficient: false, recovery_days: 0, plan_available: false, week_partial: false, days_elapsed: 7 },
    }));
    expect(chips).toContain('Baseline withheld (1 of 4 weeks)');
    expect(chips).toContain('40 load, measured');
    expect(chips.some((chip) => chip.startsWith('Plan linked'))).toBe(false);
  });

  it('has no chips without a sample', () => {
    expect(sampleChips({})).toEqual([]);
  });
});

describe('basis labels', () => {
  it('names the evidence a claim rests on', () => {
    expect(basisLabel('baseline.delta_load_pct')).toBe('4-week baseline');
    expect(basisLabel('plan.completion_pct')).toBe('Planned sessions');
    expect(basisLabel('recovery.readiness_avg')).toBe('Recorded recovery');
    expect(basisLabel('load_state.tsb')).toBe('Load state');
    expect(basisLabel('totals.load')).toBe('Week totals');
    expect(basisLabel('unknown.field')).toBe('Recorded evidence');
    expect(basisLabel(null)).toBe('Recorded evidence');
  });
});