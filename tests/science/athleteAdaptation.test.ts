import { describe, expect, it } from 'vitest';
import {
  ADAPTATION_WEEKS,
  adaptationForBriefing,
  buildAdaptationBlock,
  classifyAdaptation,
  efficiencyOf,
  linearSlope,
} from '../../base44/shared/athleteAdaptation.ts';
import { addDays, weekStartOf } from '../../base44/shared/weeklySynthesis.ts';

const ATHLETE = 'athlete-1';
const AS_OF = '2026-12-09'; // Wednesday
const WEEK0 = weekStartOf(AS_OF); // 2026-12-07
const weekBack = (n: number) => addDays(WEEK0, -7 * n);

const session = (date: string, over: any = {}) => ({
  id: `s-${date}-${over.sport ?? 'running'}-${over.distance_km ?? 0}-${over.avg_power ?? 0}-${over.session_trimp ?? 0}`,
  athlete_id: ATHLETE,
  date,
  sport: 'running',
  duration_minutes: 40,
  session_trimp: 50,
  load_source: 'summary',
  ...over,
});

const efRun = (date: string, km: number, over: any = {}) =>
  session(date, {
    distance_km: km,
    avg_hr: 150,
    load_source: 'stream',
    load_coverage_pct: 92,
    session_trimp: 60,
    ...over,
  });

const efBike = (date: string, watts: number) =>
  session(date, {
    sport: 'cycling',
    avg_power: watts,
    avg_hr: 150,
    load_source: 'stream',
    load_coverage_pct: 92,
    session_trimp: 60,
  });

/** One recorded session in each of the previous eleven completed weeks. */
const fillerWeeks = (load = 50, sport = 'running') =>
  Array.from({ length: 11 }, (_, index) => session(addDays(weekBack(index + 1), 2), { session_trimp: load, sport }));

const metricsBlock = (readiness = 60) => [
  ...Array.from({ length: 6 }, (_, index) => ({ date: addDays(AS_OF, -(index + 1)), readiness_score: readiness, calculated_ctl: 45, calculated_atl: 50, calculated_tsb: -5 })),
  ...Array.from({ length: 6 }, (_, index) => ({ date: addDays(AS_OF, -(index + 15)), readiness_score: readiness, calculated_ctl: 42, calculated_atl: 40, calculated_tsb: 2 })),
];

const build = (over: any = {}) =>
  buildAdaptationBlock({
    athleteId: ATHLETE,
    asOf: AS_OF,
    tier: 'conservative',
    sessions: over.sessions ?? fillerWeeks(),
    metrics: over.metrics ?? metricsBlock(),
    planSessions: over.planSessions ?? [],
    syntheses: over.syntheses ?? [],
    hasActivePlan: over.hasActivePlan ?? false,
  });

describe('date helpers and trends', () => {
  it('computes a least-squares slope and refuses a flat x axis', () => {
    expect(linearSlope([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])).toBeCloseTo(2, 6);
    expect(linearSlope([{ x: 1, y: 1 }, { x: 1, y: 4 }])).toBeNull();
    expect(linearSlope([{ x: 0, y: 1 }])).toBeNull();
  });

  it('excludes the current partial week from every trend input', () => {
    const block = build({
      sessions: [...fillerWeeks(), session(AS_OF, { session_trimp: 300 })],
    });
    expect(block.consistency.current_week_sessions).toBe(1);
    expect(block.consistency.current_week_partial).toBe(true);
    // Eleven completed weeks, none of which is the current one.
    expect(block.consistency.complete_weeks).toBe(ADAPTATION_WEEKS - 1);
    expect(block.consistency.complete_weeks_with_training).toBe(11);
    expect(block.evidence_gaps.some((gap: string) => gap.includes('current week is still running'))).toBe(true);
  });
});

describe('measured performance evidence', () => {
  it('accepts only stream-verified sessions with near-complete heart-rate coverage', () => {
    expect(efficiencyOf(efRun('2026-12-01', 8))).not.toBeNull();
    expect(efficiencyOf(session('2026-12-01', { distance_km: 8, avg_hr: 150 }))).toBeNull();
    expect(efficiencyOf(efRun('2026-12-01', 8, { load_coverage_pct: 40 }))).toBeNull();
    expect(efficiencyOf(efRun('2026-12-01', 8, { avg_hr: 210 }))).toBeNull();
    expect(efficiencyOf(efRun('2026-12-01', 0))).toBeNull();
  });

  it('classifies a real measured improvement as progressing', () => {
    const sessions = [
      ...fillerWeeks(),
      // Prior block: slower at the same heart rate.
      efRun(addDays(weekBack(5), 1), 7.4),
      efRun(addDays(weekBack(6), 1), 7.4),
      efRun(addDays(weekBack(7), 1), 7.4),
      // Recent block: faster at the same heart rate.
      efRun(addDays(weekBack(1), 1), 8.2),
      efRun(addDays(weekBack(2), 1), 8.2),
      efRun(addDays(weekBack(3), 1), 8.2),
      efRun(addDays(weekBack(4), 1), 8.2),
    ];
    const block = build({ sessions });
    expect(block.performance.available).toBe(true);
    expect(block.performance.ef_delta_pct).toBeGreaterThan(2);
    expect(block.classification.state).toBe('progressing');
    expect(block.classification.confidence).toBe('high');
    expect(block.working.some((item: any) => item.provenance === 'measured')).toBe(true);
  });

  it('withholds performance when the sport mix changed between blocks', () => {
    const sessions = [
      ...Array.from({ length: 4 }, (_, index) => session(addDays(weekBack(index + 5), 2), { sport: 'running', session_trimp: 60 })),
      ...Array.from({ length: 4 }, (_, index) => session(addDays(weekBack(index + 1), 2), { sport: 'cycling', session_trimp: 60 })),
      efBike(addDays(weekBack(1), 3), 260),
      efBike(addDays(weekBack(2), 3), 260),
      efBike(addDays(weekBack(3), 3), 260),
      efRun(addDays(weekBack(5), 3), 8),
      efRun(addDays(weekBack(6), 3), 8),
      efRun(addDays(weekBack(7), 3), 8),
    ];
    const block = build({ sessions });
    expect(block.performance.available).toBe(false);
    expect(block.performance.reason).toBe('sport_mix_shift');
    expect(block.evidence_gaps.some((gap: string) => gap.includes('mix of sports changed'))).toBe(true);
  });
});

describe('the three mistakes this layer exists to prevent', () => {
  it('does not treat a rising CTL as proof of improved performance', () => {
    const sessions = [
      ...Array.from({ length: 4 }, (_, index) => session(addDays(weekBack(index + 1), 2), { session_trimp: 90 })),
      ...Array.from({ length: 4 }, (_, index) => session(addDays(weekBack(index + 5), 2), { session_trimp: 40 })),
      ...Array.from({ length: 3 }, (_, index) => session(addDays(weekBack(index + 9), 2), { session_trimp: 40 })),
    ];
    const block = build({ sessions });
    expect(block.performance.available).toBe(false);
    expect(block.load.delta_pct).toBeGreaterThan(50);
    expect(block.classification.state).toBe('uncertain');
    expect(block.classification.confidence).toBe('low');
    expect(block.classification.explanation).toContain('no stream-recorded session');
    expect(block.classification.basis).toContain('performance.available');
  });

  it('does not treat a lower load as proof of lost fitness', () => {
    const sessions = [
      ...Array.from({ length: 4 }, (_, index) => session(addDays(weekBack(index + 1), 2), { session_trimp: 20 })),
      ...Array.from({ length: 4 }, (_, index) => session(addDays(weekBack(index + 5), 2), { session_trimp: 90 })),
      ...Array.from({ length: 3 }, (_, index) => session(addDays(weekBack(index + 9), 2), { session_trimp: 80 })),
    ];
    const block = build({ sessions });
    expect(block.load.delta_pct).toBeLessThan(-50);
    expect(block.classification.state).toBe('uncertain');
    expect(block.classification.explanation).toContain('lost fitness is not claimed');
  });

  it('classifies detraining only when measured performance also fell', () => {
    const sessions = [
      ...Array.from({ length: 4 }, (_, index) => session(addDays(weekBack(index + 1), 2), { session_trimp: 20 })),
      ...Array.from({ length: 4 }, (_, index) => session(addDays(weekBack(index + 5), 2), { session_trimp: 90 })),
      efRun(addDays(weekBack(5), 3), 8.2),
      efRun(addDays(weekBack(6), 3), 8.2),
      efRun(addDays(weekBack(7), 3), 8.2),
      efRun(addDays(weekBack(1), 3), 7.3),
      efRun(addDays(weekBack(2), 3), 7.3),
      efRun(addDays(weekBack(3), 3), 7.3),
    ];
    const block = build({ sessions });
    expect(block.performance.ef_delta_pct).toBeLessThan(-2);
    expect(block.classification.state).toBe('detraining');
    expect(block.classification.basis).toContain('performance.ef_delta_pct');
    expect(block.notWorking.some((item: any) => item.provenance === 'measured')).toBe(true);
  });

  it('treats a sustained near-zero block as detraining but never estimates the loss', () => {
    const sessions = [
      ...Array.from({ length: 4 }, (_, index) => session(addDays(weekBack(index + 5), 2), { session_trimp: 80 })),
      session(addDays(AS_OF, -22), { session_trimp: 5 }),
    ];
    const block = build({ sessions });
    expect(block.consistency.longest_gap_days).toBeGreaterThanOrEqual(21);
    expect(block.load.delta_pct).toBeLessThan(-15);
    expect(block.classification.state).toBe('detraining');
    expect(block.classification.confidence).toBe('low');
    expect(block.classification.explanation).toContain('No stream-recorded session shows the size');
  });
});

describe('maintenance and insufficient evidence', () => {
  it('reports maintenance when load and measured performance both hold', () => {
    const sessions = [
      ...fillerWeeks(50),
      // One comparable session in every one of the eight comparison weeks, so load
      // and measured performance are symmetric and neither is nudged by the fixture.
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((week) => efRun(addDays(weekBack(week), 1), 8)),
    ];
    const block = build({ sessions });
    expect(block.classification.state).toBe('maintaining');
    expect(block.classification.confidence).toBe('moderate');
  });

  it('refuses to classify an athlete with too few recorded weeks', () => {
    const block = build({ sessions: [session(addDays(weekBack(1), 2)), session(addDays(weekBack(2), 2))] });
    expect(block.window.sufficient).toBe(false);
    expect(block.classification.state).toBe('uncertain');
    expect(block.classification.confidence).toBe('low');
    expect(block.evidence_gaps.some((gap: string) => gap.includes('a direction needs 4'))).toBe(true);
    expect(block.working).toEqual([]);
  });

  it('falls back to uncertain when the recorded signals disagree', () => {
    const classification = classifyAdaptation({
      consistency: { sufficient: true, trend: 'declining', longest_gap_days: 4, complete_weeks: 8, complete_weeks_with_training: 8 },
      load: { delta_pct: 40, tsb: -5 },
      performance: { available: true, ef_delta_pct: 0, sessions_recent: 3 },
      recovery: { pace: 'unknown' },
      adherence: { available: true, completion_pct: 40 },
    });
    expect(classification.state).toBe('uncertain');
    expect(classification.basis).toContain('adherence.completion_pct');
  });
});

describe('load structure and recovery', () => {
  it('withholds monotony until a week holds five recorded training days', () => {
    const sparse = build({
      sessions: [
        ...fillerWeeks(),
        session(addDays(weekBack(1), 1), { session_trimp: 60 }),
        session(addDays(weekBack(1), 3), { session_trimp: 80 }),
      ],
    });
    expect(sparse.load.monotony).toBeNull();
    expect(sparse.load.monotony_reason).toBe('too_few_recorded_days');

    const dense = build({
      sessions: [
        ...fillerWeeks(),
        ...[0, 1, 2, 3, 4].map((offset) =>
          session(addDays(weekBack(1), offset), { session_trimp: 60 + offset * 10 }),
        ),
      ],
    });
    expect(dense.load.monotony).not.toBeNull();
    expect(dense.load.strain).not.toBeNull();
  });

  it('counts distinct recovery dates rather than duplicate rows as coverage', () => {
    const duplicateSameDay = Array.from({ length: 6 }, () => ({
      date: addDays(AS_OF, -1),
      readiness_score: 58,
      hrv: 52,
    }));
    const block = build({ metrics: duplicateSameDay });
    expect(block.recovery.days_recent).toBe(1);
    expect(block.recovery.available).toBe(false);
    expect(block.recovery.pace).toBe('unknown');
    expect(block.evidence_gaps.some((gap: string) => gap.includes('recorded on 1 of the last 14 days'))).toBe(true);
  });

  it('collapses duplicate same-day recovery rows before calculating window averages', () => {
    const metrics = [
      ...[40, 80, 40, 80].map((readiness_score) => ({
        date: addDays(AS_OF, -1), readiness_score, hrv: 50, resting_hr: 48, sleep_duration_hours: 7,
      })),
      { date: addDays(AS_OF, -2), readiness_score: 60, hrv: 52, resting_hr: 49, sleep_duration_hours: 8 },
      { date: addDays(AS_OF, -3), readiness_score: 70, hrv: 54, resting_hr: 50, sleep_duration_hours: 7 },
      { date: addDays(AS_OF, -4), readiness_score: 80, hrv: 56, resting_hr: 51, sleep_duration_hours: 8 },
    ];
    const block = build({ metrics });
    // The four duplicate rows on day one collapse to one daily median (60).
    expect(block.recovery.days_recent).toBe(4);
    expect(block.recovery.readiness_recent).toBe(68);
    expect(block.recovery.hrv_recent).toBe(53);
    expect(block.recovery.resting_hr_recent).toBe(50);
    expect(block.recovery.sleep_recent).toBe(7.5);
  });

  it('uses one daily value per date in weekly recovery summaries and rest coverage', () => {
    const weekStart = weekBack(1);
    const duplicateRows = [40, 80, 40, 80].map((readiness_score) => ({
      date: addDays(weekStart, 1),
      readiness_score,
      hrv: 50,
      resting_hr: 48,
      sleep_duration_hours: 7,
      confirmed_rest: true,
    }));
    const metrics = [
      ...duplicateRows,
      { date: addDays(weekStart, 2), readiness_score: 60, hrv: 52, resting_hr: 49, sleep_duration_hours: 8 },
      { date: addDays(weekStart, 3), readiness_score: 70, hrv: 54, resting_hr: 50, sleep_duration_hours: 7 },
      { date: addDays(weekStart, 4), readiness_score: 80, hrv: 56, resting_hr: 51, sleep_duration_hours: 8 },
    ];
    const block = build({ metrics });
    const week = block.weeks.find((row: any) => row.week_start === weekStart);
    expect(week.readiness_avg).toBe(68);
    expect(week.hrv_avg).toBe(53);
    expect(week.resting_hr_avg).toBe(50);
    expect(week.recovery_days).toBe(4);
    expect(week.rest_days).toBe(1);
  });

  it('excludes future and malformed recovery dates from weekly and current summaries', () => {
    const metrics = [
      { date: addDays(AS_OF, -1), readiness_score: 60, hrv: 50 },
      { date: addDays(AS_OF, 1), readiness_score: 10, hrv: 20 },
      { date: '2026-02-30', readiness_score: 5, hrv: 10 },
    ];
    const block = build({ metrics });
    const currentWeek = block.weeks.find((row: any) => row.week_start === WEEK0);
    expect(currentWeek.recovery_days).toBe(1);
    expect(currentWeek.readiness_avg).toBe(60);
    expect(block.recovery.days_recent).toBe(1);
    expect(block.recovery.readiness_recent).toBe(60);
  });

  it('reports recovery lagging only when load rose and readiness fell', () => {
    const heavy = Array.from({ length: 4 }, (_, index) =>
      session(addDays(weekBack(index + 1), 2), { session_trimp: 100 }),
    );
    const light = Array.from({ length: 4 }, (_, index) =>
      session(addDays(weekBack(index + 5), 2), { session_trimp: 40 }),
    );
    const declining = [
      ...Array.from({ length: 6 }, (_, index) => ({ date: addDays(AS_OF, -(index + 1)), readiness_score: 48 })),
      ...Array.from({ length: 6 }, (_, index) => ({ date: addDays(AS_OF, -(index + 15)), readiness_score: 66 })),
    ];
    const block = build({ sessions: [...heavy, ...light, ...fillerWeeks(0).slice(4)], metrics: declining });
    expect(block.recovery.available).toBe(true);
    expect(block.recovery.readiness_delta).toBe(-18);
    expect(block.recovery.pace).toBe('lagging');
    expect(block.notWorking.some((item: any) => item.basis === 'recovery.pace')).toBe(true);
  });

  it('states recovery cannot be assessed when nothing was recorded', () => {
    const block = build({ metrics: [] });
    expect(block.recovery.available).toBe(false);
    expect(block.recovery.pace).toBe('unknown');
    expect(block.evidence_gaps.some((gap: string) => gap.includes('recovery pacing cannot be assessed'))).toBe(true);
  });
});

describe('plan completion', () => {
  it('separates completed, partial and skipped planned sessions', () => {
    const planSessions = [
      { date: addDays(weekBack(1), 1), status: 'completed' },
      { date: addDays(weekBack(1), 3), status: 'completed' },
      { date: addDays(weekBack(2), 1), status: 'partial' },
      { date: addDays(weekBack(2), 3), status: 'skipped' },
    ];
    const block = build({ planSessions, hasActivePlan: true });
    expect(block.adherence.available).toBe(true);
    expect(block.adherence.completed).toBe(2);
    expect(block.adherence.partial).toBe(1);
    expect(block.adherence.skipped).toBe(1);
    expect(block.adherence.completion_pct).toBe(63);
  });

  it('ignores malformed calendar dates in historical plan completion buckets', () => {
    const planSessions = [
      { date: addDays(weekBack(1), 1), status: 'completed' },
      { date: addDays(weekBack(1), 3), status: 'skipped' },
      { date: addDays(weekBack(2), 1), status: 'completed' },
      { date: addDays(weekBack(2), 3), status: 'partial' },
      // Lexically falls inside the prior week, but is not a calendar date.
      { date: '2026-11-2Z', status: 'completed' },
    ];
    const block = build({ planSessions, hasActivePlan: true });
    expect(block.adherence.planned).toBe(4);
    expect(block.adherence.completed).toBe(2);
    expect(block.adherence.partial).toBe(1);
    expect(block.adherence.skipped).toBe(1);
  });

  it('retains coverage when historical plan records exist without a currently active plan', () => {
    const planSessions = [
      { date: addDays(weekBack(1), 1), status: 'completed' },
      { date: addDays(weekBack(1), 3), status: 'skipped' },
      { date: addDays(weekBack(2), 1), status: 'completed' },
      { date: addDays(weekBack(2), 3), status: 'partial' },
    ];
    const block = build({ planSessions, hasActivePlan: false });
    expect(block.adherence.available).toBe(true);
    expect(block.evidence_coverage.adherence.status).toBe('adequate');
    expect(block.evidence_coverage.adherence.has_active_plan).toBe(false);
  });

  it('does not assess completion without a linked plan', () => {
    const block = build();
    expect(block.adherence.available).toBe(false);
    expect(block.evidence_gaps.some((gap: string) => gap.includes('completion against a prescription is not assessed'))).toBe(true);
  });
});

describe('continuity and briefing handoff', () => {
  it('connects stored weekly syntheses without carrying identifiers', () => {
    const block = build({
      syntheses: [
        { week_start: weekBack(1), status: 'complete', headline: 'Three sessions recorded.' },
        { week_start: weekBack(2), status: 'insufficient', headline: 'No workouts are recorded.' },
      ],
    });
    expect(block.weekly_history).toHaveLength(2);
    expect(block.weeks_with_synthesis).toBe(2);
    const briefing = adaptationForBriefing(block);
    expect(briefing.state).toBe(block.classification.state);
    expect(JSON.stringify(briefing)).not.toContain(ATHLETE);
    expect(briefing.evidence_gaps.length).toBeGreaterThan(0);
  });

  it('reports domain-specific evidence coverage without blending it into a score', () => {
    const block = build({
      sessions: fillerWeeks(),
      metrics: Array.from({ length: 3 }, (_, index) => ({
        date: addDays(AS_OF, -(index + 1)),
        readiness_score: 60,
      })),
    });
    expect(block.evidence_coverage.training).toEqual({
      status: 'adequate',
      observed: 11,
      required: 4,
      window_weeks: 11,
    });
    expect(block.evidence_coverage.performance.status).toBe('missing');
    expect(block.evidence_coverage.performance.required_per_block).toBe(3);
    expect(block.evidence_coverage.recovery).toEqual({
      status: 'limited',
      observed: 3,
      required: 4,
      window_days: 14,
    });
    expect(block.evidence_coverage.adherence.status).toBe('not_linked');
    expect(adaptationForBriefing(block).evidence_coverage).toEqual(block.evidence_coverage);
  });

  it('labels every statement with its provenance', () => {
    const block = build({
      sessions: [
        ...fillerWeeks(),
        efRun(addDays(weekBack(5), 1), 7.4),
        efRun(addDays(weekBack(6), 1), 7.4),
        efRun(addDays(weekBack(7), 1), 7.4),
        efRun(addDays(weekBack(1), 1), 8.2),
        efRun(addDays(weekBack(2), 1), 8.2),
        efRun(addDays(weekBack(3), 1), 8.2),
      ],
    });
    const provenances = new Set([
      ...block.working.map((item: any) => item.provenance),
      ...block.signals.map((signal: any) => signal.provenance),
    ]);
    expect(provenances.has('measured')).toBe(true);
    expect(provenances.has('calculated')).toBe(true);
    expect(block.provenance_legend.measured).toContain('stream-verified');
  });
});