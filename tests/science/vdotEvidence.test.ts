import { describe, expect, it } from 'vitest';
import { computeVdotFromSessions } from '../../base44/shared/vdotEvidence.ts';

const NOW = Date.parse('2026-12-28T00:00:00.000Z');
const recentDate = '2026-12-20';
const run = (overrides = {}) => ({
  id: 'run-1', date: recentDate, sport: 'running',
  duration_seconds: 1200, distance_km: 5,
  ...overrides,
});

describe('activity-derived VDOT evidence', () => {
  it('selects a recent running activity and labels it as unverified activity evidence', () => {
    const result = computeVdotFromSessions([run()], {}, NOW);
    expect(result.vdot).toBeGreaterThan(0);
    expect(result.source_session_id).toBe('run-1');
    expect(result.evidence_type).toBe('activity-derived');
    expect(result.evidence_confidence).toBe('limited');
    expect(result.evidence_note).toContain('Race or time-trial status is not recorded');
    expect(result.source).toContain('recorded run');
  });

  it('accepts trail running but never lets cycling influence running VDOT', () => {
    const result = computeVdotFromSessions([
      run({ id: 'ride', sport: 'cycling', duration_seconds: 1200, distance_km: 30 }),
      run({ id: 'trail', sport: 'trail_running', duration_seconds: 1200, distance_km: 5 }),
    ], {}, NOW);
    expect(result.source_session_id).toBe('trail');
    expect(result.source_sport).toBe('trail_running');
  });

  it('rejects future-dated, malformed and stale activities', () => {
    const result = computeVdotFromSessions([
      run({ id: 'future', date: '2027-01-03' }),
      run({ id: 'malformed', date: 'not-a-date' }),
      run({ id: 'stale', date: '2026-05-01' }),
    ], {}, NOW);
    expect(result.vdot).toBeNull();
    expect(result.evidence_type).toBe('none');
  });

  it('rejects non-finite duration and distance instead of calculating from corrupt values', () => {
    const result = computeVdotFromSessions([
      run({ id: 'nan-duration', duration_seconds: NaN }),
      run({ id: 'infinite-distance', distance_km: Infinity }),
      run({ id: 'missing-distance', distance_km: null }),
    ], {}, NOW);
    expect(result.vdot).toBeNull();
  });

  it('uses the stored estimate as fallback when no recent activity qualifies', () => {
    const result = computeVdotFromSessions([], { vdot_estimate: 48 }, NOW);
    expect(result.vdot).toBeNull();
    expect(result.source).toBe('Stored VDOT');
    expect(result.evidence_type).toBe('stored-estimate');
    expect(result.evidence_confidence).toBe('unknown');
  });
});
