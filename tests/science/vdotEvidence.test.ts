import { describe, expect, it } from 'vitest';
import { computeVdotFromSessions } from '../../base44/shared/vdotEvidence.ts';

const NOW = Date.parse('2026-12-28T00:00:00.000Z');
const recentDate = '2026-12-20';
const run = (overrides = {}) => ({
  id: 'run-1', date: recentDate, sport: 'running',
  duration_seconds: 1200, distance_km: 5,
  ...overrides,
});

describe('VDOT performance evidence protection', () => {
  it('preserves stored VDOT when recent ordinary running activities are present', () => {
    const result = computeVdotFromSessions([
      run({ id: 'easy-comeback', duration_seconds: 1800, distance_km: 4 }),
      run({ id: 'steady-training', duration_seconds: 1200, distance_km: 5 }),
    ], { vdot_estimate: 52 }, NOW);
    expect(result.vdot).toBeNull();
    expect(result.source).toBe('Stored VDOT');
    expect(result.evidence_type).toBe('stored-estimate');
    expect(result.evidence_confidence).toBe('unknown');
    expect(result.source_session_id).toBeNull();
    expect(result.evidence_note).toContain('Recent training activities are not race or time-trial evidence');
  });

  it('does not treat cycling or trail running as verified race-performance evidence', () => {
    const result = computeVdotFromSessions([
      run({ id: 'ride', sport: 'cycling', duration_seconds: 1200, distance_km: 30 }),
      run({ id: 'trail', sport: 'trail_running' }),
    ], { vdot_estimate: 48 }, NOW);
    expect(result.vdot).toBeNull();
    expect(result.source).toBe('Stored VDOT');
    expect(result.evidence_type).toBe('stored-estimate');
    expect(result.source_session_id).toBeNull();
  });

  it('rejects future-dated, malformed and stale activities as current evidence', () => {
    const result = computeVdotFromSessions([
      run({ id: 'future', date: '2027-01-03' }),
      run({ id: 'malformed', date: 'not-a-date' }),
      run({ id: 'stale', date: '2026-05-01' }),
    ], {}, NOW);
    expect(result.vdot).toBeNull();
    expect(result.evidence_type).toBe('none');
    expect(result.evidence_note).toContain('No verified race');
  });

  it('does not invent a VDOT when no stored estimate or verified performance exists', () => {
    const result = computeVdotFromSessions([run()], {}, NOW);
    expect(result.vdot).toBeNull();
    expect(result.source).toBe('No verified race performance');
    expect(result.evidence_type).toBe('none');
  });

  it('rejects malformed session collections without throwing', () => {
    expect(computeVdotFromSessions(null, { vdot_estimate: 48 }, NOW).source).toBe('Stored VDOT');
    expect(computeVdotFromSessions([null, {}, { sport: 'running', date: 'bad' }], {}, NOW).vdot).toBeNull();
  });
});
