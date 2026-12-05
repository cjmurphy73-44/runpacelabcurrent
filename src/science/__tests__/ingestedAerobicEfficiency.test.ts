import { describe, expect, it } from 'vitest';
import { computeDecouplingAndEF } from '../../../base44/shared/physiology';

const ride = (step = 1) => Array.from({ length: 3600 / step + 1 }, (_, index) => ({
  time: index * step, ngp: 200, hr: index * step < 1950 ? 140 : 154,
}));

describe('ingested aerobic efficiency', () => {
  it.each([1, 3, 5])('uses elapsed-time integration at a %i second sampling interval', step => {
    const observed = computeDecouplingAndEF(ride(step), 60);
    // At unchanged 200 W, increasing HR from 140 to 154 yields
    // 100 * (1 - (200/154)/(200/140)) = 9.09% drift.
    expect(observed.aerobic_decoupling).toBeCloseTo(9.09, 1);
    expect(observed.efficiency_factor).toBeCloseTo(200 / (140 * 1950 / 3600 + 154 * 1650 / 3600), 3);
  });

  it('does not let dense samples in one half compensate for gaps in the other', () => {
    const stream = ride().filter(point => point.time < 2350 || point.time > 3050);
    expect(computeDecouplingAndEF(stream, 60).aerobic_decoupling).toBeNull();
  });

  it('does not use summary HR to fabricate paired telemetry', () => {
    const stream = ride().map(point => ({ ...point, hr: null }));
    expect(computeDecouplingAndEF(stream, 60, 145)).toMatchObject({
      avg_ngp: 200, efficiency_factor: null, aerobic_decoupling: null,
    });
  });

  it('rejects duplicate timestamps rather than overweighting a sensor burst', () => {
    const stream = ride();
    stream[22].time = stream[21].time;
    expect(computeDecouplingAndEF(stream, 60).efficiency_factor).toBeNull();
  });
});
