import { describe, expect, it } from 'vitest';
import { deriveRunningThresholdPace } from '../../base44/shared/thresholdPace.ts';

describe('running threshold evidence date eligibility', () => {
  it('excludes future-dated runs from observed threshold evidence', () => {
    const future = new Date(Date.now() + 3 * 86400000).toISOString();
    const result = deriveRunningThresholdPace([{
      date: future, sport: 'running', duration_seconds: 1500, distance_km: 5, avg_hr: 170,
    }], 50, null, 170);
    expect(result.observedRunCount).toBe(0);
    expect(result.source).toBe('VDOT Daniels T-pace');
  });

  it('does not count future-dated cross-training as recent context', () => {
    const future = new Date(Date.now() + 3 * 86400000).toISOString();
    const result = deriveRunningThresholdPace([{
      date: future, sport: 'cycling', duration_seconds: 3600, distance_km: 30,
    }], 50, null, null);
    expect(result.recentCrossTrainCount).toBe(0);
    expect(result.source).toBe('VDOT Daniels T-pace');
  });

  it('ignores malformed dates rather than treating them as recent', () => {
    const result = deriveRunningThresholdPace([{
      date: 'not-a-date', sport: 'running', duration_seconds: 1800, distance_km: 6, avg_hr: 170,
    }], 50, null, 170);
    expect(result.observedRunCount).toBe(0);
  });
});

  it('rejects non-finite duration and distance values from observed threshold evidence', () => {
    const recent = new Date().toISOString();
    const result = deriveRunningThresholdPace([
      { date: recent, sport: 'running', duration_seconds: Infinity, distance_km: 5, avg_hr: 170 },
      { date: recent, sport: 'running', duration_seconds: 1800, distance_km: Infinity, avg_hr: 170 },
      { date: recent, sport: 'running', duration_seconds: 1800, distance_km: NaN, avg_hr: 170 },
    ], 50, null, 170);
    expect(result.observedRunCount).toBe(0);
  });

  it('does not fall back to a non-finite stored threshold pace', () => {
    const result = deriveRunningThresholdPace([], null, Infinity, null);
    expect(result.paceMs).toBeNull();
    expect(result.source).toBe('Set VDOT or a baseline');
  });
