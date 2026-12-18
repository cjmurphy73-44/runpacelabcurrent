import { describe, it, expect } from 'vitest';
import { buildAerobicDevelopment } from '../../base44/shared/aerobicDevelopment.ts';
import { addDays } from '../../base44/shared/weeklySynthesis.ts';

const AS_OF = '2026-12-09';
const EASY_ZONES = [1800, 900, 200, 100, 0];
const INTERVAL_ZONES = [200, 400, 300, 1200, 900];

function easySession(date: string, ef: number, overrides: any = {}) {
  const hr = 145;
  const minutes = 60;
  const speed = ef * hr; // metres per second implied by the efficiency factor
  return {
    sport: 'running',
    date,
    duration_minutes: minutes,
    distance_km: (speed * minutes * 60) / 1000,
    avg_hr: hr,
    max_hr: 190,
    efficiency_factor: ef,
    load_source: 'stream',
    load_coverage_pct: 95,
    zone_seconds: EASY_ZONES,
    zone_method: 'stream',
    ...overrides,
  };
}

function series({ sessions = 12, every = 5, startEf = 0.018, weeklyGain = 0.01 } = {}) {
  const first = addDays(AS_OF, -(sessions - 1) * every);
  return Array.from({ length: sessions }, (_, index) => {
    const ef = startEf * (1 + weeklyGain) ** ((index * every) / 7);
    return easySession(addDays(first, index * every), ef);
  });
}

describe('Aerobic development', () => {
  it('reads an improving efficiency trend from comparable steady sessions', () => {
    const block = buildAerobicDevelopment({ sessions: series(), asOf: AS_OF });
    expect(block.available).toBe(true);
    const running = block.sports[0];
    expect(running.sport).toBe('running');
    expect(running.sessions).toBe(12);
    expect(running.change_pct).toBeGreaterThan(3);
    expect(running.slope_pct_per_30d).toBeGreaterThan(0);
    expect(running.trend).toBe('improving');
  });

  it('refuses a trend below the sample minimum instead of showing a noisy slope', () => {
    const block = buildAerobicDevelopment({ sessions: series({ sessions: 4 }), asOf: AS_OF });
    expect(block.available).toBe(false);
    const running = block.sports[0];
    expect(running.available).toBe(false);
    expect(running.reason).toBe('sessions_below_minimum');
    expect(running.slope_pct_per_30d).toBeNull();
    expect(block.evidence_gaps.join(' ')).toMatch(/sessions across 28 days are needed/i);
  });

  it('keeps interval sessions out of the efficiency trend but inside the distribution', () => {
    const steady = series({ sessions: 8, every: 7 });
    const intervals = Array.from({ length: 6 }, (_, index) =>
      easySession(addDays(AS_OF, -(index + 1) * 7 - 3), 0.03, { zone_seconds: INTERVAL_ZONES }),
    );
    const block = buildAerobicDevelopment({ sessions: [...steady, ...intervals], asOf: AS_OF });
    const running = block.sports[0];
    expect(running.sessions).toBe(8);
    expect(running.change_pct).toBeLessThan(20);
    expect(running.distribution).toBeTruthy();
    expect(running.distribution.hard_pct).toBeGreaterThan(10);
  });

  it('leaves a session with drifting pace and heart rate out of the trend', () => {
    const sessions = series({ sessions: 10, every: 6 });
    sessions[4] = { ...sessions[4], aerobic_decoupling: 16 };
    const block = buildAerobicDevelopment({ sessions, asOf: AS_OF });
    expect(block.sports[0].sessions).toBe(9);
    expect(block.evidence_gaps.join(' ')).toMatch(/drifted more than 10%/i);
  });

  it('states that no trend exists when nothing is comparable', () => {
    const block = buildAerobicDevelopment({ sessions: [], asOf: AS_OF });
    expect(block.available).toBe(false);
    expect(block.sports).toEqual([]);
    expect(block.evidence_gaps.join(' ')).toMatch(/no sessions are recorded/i);
  });
});