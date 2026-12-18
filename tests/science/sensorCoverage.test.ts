import { describe, expect, it } from 'vitest';
import { summarizeSensorCoverage } from '../../base44/shared/recordingWindows.js';

const stream = (count, point = () => ({})) =>
  Array.from({ length: count + 1 }, (_, time) => ({ time, ...point(time) }));

describe('sensor-specific recording coverage', () => {
  it('measures each sensor independently rather than reusing elapsed or HR coverage', () => {
    const points = stream(10, (time) => ({
      heart_rate: 140,
      power: time <= 4 ? 0 : null,
      speed: 3,
      distance: time * 3,
      cadence: null,
    }));
    const result = summarizeSensorCoverage(points, 10);
    expect(result?.heart_rate_pct).toBe(100);
    expect(result?.power_pct).toBe(40);
    expect(result?.speed_pct).toBe(100);
    expect(result?.distance_pct).toBe(100);
    expect(result?.cadence_pct).toBe(0);
  });

  it('counts zero-watt coasting as a real power sample', () => {
    const result = summarizeSensorCoverage(stream(10, () => ({ power: 0 })), 10);
    expect(result?.power_pct).toBe(100);
  });

  it('does not bridge missing intervals or extend coverage beyond the activity duration', () => {
    const points = [0, 1, 2, 3, 4, 8, 9, 10].map((time) => ({ time, power: time === 10 ? 100 : null }));
    const result = summarizeSensorCoverage(points, 10);
    expect(result?.power_pct).toBe(10);
  });

  it('fails closed for missing streams, invalid durations and unordered timestamps', () => {
    expect(summarizeSensorCoverage([], 10)).toBeNull();
    expect(summarizeSensorCoverage(stream(2), 0)).toBeNull();
    expect(summarizeSensorCoverage([{ time: 0 }, { time: 0, power: 200 }], 1)).toBeNull();
  });

  it('rejects impossible sensor values instead of counting them as coverage', () => {
    const result = summarizeSensorCoverage(stream(10, () => ({
      power: 3000, heart_rate: 260, speed: 40, cadence: 500,
    })), 10);
    expect(result?.power_pct).toBe(0);
    expect(result?.heart_rate_pct).toBe(0);
    expect(result?.speed_pct).toBe(0);
    expect(result?.cadence_pct).toBe(0);
  });
});