import { describe, it, expect } from 'vitest';
import {
  buildPerformanceTrajectory,
  formScore,
  raceReadiness,
} from '../../base44/shared/performanceTrajectory.ts';

const base = {
  asOf: '2026-12-09',
  currentForm: { date: '2026-12-09', ctl: 50, atl: 48, tsb: 2 },
  adaptation: { load: { atl_ctl_ratio: 0.96 } },
  readiness: { recent: 68, prior: 66, days: 12 },
  consistency: { sessions_per_week: 4, complete_weeks: 8 },
  peakCtl: 55,
  specificityPct: 70,
};

describe('Performance trajectory: readiness', () => {
  it('scores form fully inside the productive band and falls away outside it', () => {
    expect(formScore(-5)).toBe(100);
    expect(formScore(10)).toBe(100);
    expect(formScore(15)).toBe(100);
    expect(formScore(-15)).toBe(70);
    expect(formScore(25)).toBe(70);
    expect(formScore(null)).toBeNull();
  });

  it('composes readiness from named components', () => {
    const readiness = raceReadiness(base);
    expect(readiness.available).toBe(true);
    expect(readiness.score).toBeGreaterThan(50);
    expect(readiness.components.map((component) => component.key)).toEqual([
      'fitness',
      'form',
      'recovery',
      'consistency',
      'specificity',
    ]);
    expect(readiness.components.find((component) => component.key === 'fitness').score).toBe(91);
  });

  it('renormalises instead of counting a missing signal as zero', () => {
    const readiness = raceReadiness({ asOf: base.asOf, currentForm: { tsb: 0 } });
    expect(readiness.available).toBe(true);
    expect(readiness.components).toHaveLength(1);
    expect(readiness.score).toBe(100);
  });

  it('reads accumulated fatigue as overreached rather than ready', () => {
    const readiness = raceReadiness({
      ...base,
      currentForm: { ctl: 50, atl: 70, tsb: -30 },
      adaptation: { load: { atl_ctl_ratio: 1.4 } },
    });
    expect(readiness.status).toBe('overreached');
  });

  it('says readiness cannot be scored when nothing is recorded', () => {
    const readiness = raceReadiness({ asOf: base.asOf });
    expect(readiness.available).toBe(false);
    expect(readiness.status).toBe('unknown');
  });
});

describe('Performance trajectory: direction', () => {
  it('states no direction when no personal model exists', () => {
    const trajectory = buildPerformanceTrajectory({ ...base, response: { models: [], status: 'insufficient' } });
    expect(trajectory.available).toBe(false);
    expect(trajectory.direction).toBe('unknown');
    expect(trajectory.evidence_gaps.join(' ')).toMatch(/no personal model/i);
  });

  it('reads the direction from the model interval, not the point estimate', () => {
    const improving = buildPerformanceTrajectory({
      ...base,
      response: {
        status: 'authoritative',
        models: [{ label: 'Running', fit: { r2: 0.4 }, coefficients: { ctl_pct_per_10: 1.2, ctl_ci_pct_per_10: [0.3, 2.1] } }],
        forecast: { interval_level: 0.8, scenarios: [{ horizon_days: 28, change_pct: 3.4, interval_pct: [-8, 16], basis: 'reference.ctl plus 5' }] },
      },
    });
    expect(improving.direction).toBe('improving');
    expect(improving.expected_change_pct).toBe(3.4);
    expect(improving.interval_pct).toEqual([-8, 16]);

    const flat = buildPerformanceTrajectory({
      ...base,
      response: {
        status: 'provisional',
        models: [{ label: 'Running', fit: { r2: 0.1 }, coefficients: { ctl_pct_per_10: 0.9, ctl_ci_pct_per_10: [-2, 4] } }],
        forecast: { scenarios: [] },
      },
    });
    expect(flat.direction).toBe('likely_improving');
    expect(flat.evidence_gaps.join(' ')).toMatch(/provisional/i);
  });
});