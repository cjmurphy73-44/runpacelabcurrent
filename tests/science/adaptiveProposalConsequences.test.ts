import { describe, it, expect } from 'vitest';
import { proposeAdaptation } from '../../base44/shared/adaptiveProposal.ts';
import { addDays } from '../../base44/shared/weeklySynthesis.ts';

const TODAY = '2026-12-09';

const adaptation = {
  classification: { state: 'progressing', confidence: 'moderate', explanation: 'Load rose and efficiency followed.', basis: [] },
  load: { tsb: -2, atl_ctl_ratio: 1.02, delta_pct: 6, progression_risk: 'normal' },
  recovery: { available: true, pace: 'keeping pace', readiness_delta: 2 },
  adherence: { available: true, completion_pct: 92 },
  performance: { available: true, ef_delta_pct: 2.4, sessions_recent: 10 },
};

function upcoming() {
  return [
    { id: 'p1', date: addDays(TODAY, 2), sport: 'running', prescribed_duration_minutes: 60, prescribed_intensity_zone: 'Z2', status: 'pending' },
    { id: 'p2', date: addDays(TODAY, 4), sport: 'running', prescribed_duration_minutes: 45, prescribed_intensity_zone: 'Z3', status: 'pending' },
  ];
}

describe('Adaptive proposal: expected consequences', () => {
  it('simulates the proposed change against the plan as written', () => {
    const proposal = proposeAdaptation({
      adaptation,
      upcoming: upcoming(),
      today: TODAY,
      tier: 'moderate',
      startCtl: 50,
      startAtl: 48,
      tauFitness: 42,
      tauFatigue: 7,
      primarySport: 'running',
    });
    expect(proposal.warranted).toBe(true);
    const change = proposal.proposals[0];
    expect(change.expected_consequences.available).toBe(true);
    expect(change.expected_consequences.horizon_days).toBe(28);
    expect(change.expected_consequences.load_delta).toBeGreaterThan(0);
    expect(change.expected_consequences.compared_against).toMatch(/plan as written/i);
  });

  it('says the consequence is not simulated when there is no dated plan to compare', () => {
    const proposal = proposeAdaptation({
      adaptation,
      upcoming: upcoming(),
      today: TODAY,
      tier: 'moderate',
      startCtl: null,
      startAtl: null,
    });
    expect(proposal.warranted).toBe(true);
    expect(proposal.proposals[0].expected_consequences.available).toBe(false);
    expect(proposal.proposals[0].expected_consequences.reason).toBe('no_current_load_state');
  });

  it('targets a progression at the sport whose response is measured', () => {
    const sessions = [
      { id: 'c1', date: addDays(TODAY, 1), sport: 'cycling', prescribed_duration_minutes: 60, prescribed_intensity_zone: 'Z2', status: 'pending' },
      { id: 'r1', date: addDays(TODAY, 2), sport: 'running', prescribed_duration_minutes: 60, prescribed_intensity_zone: 'Z2', status: 'pending' },
    ];
    const proposal = proposeAdaptation({
      adaptation,
      upcoming: sessions,
      today: TODAY,
      tier: 'moderate',
      startCtl: 50,
      startAtl: 48,
      primarySport: 'running',
    });
    expect(proposal.proposals[0].sport).toBe('running');
  });

  it('separates two quality sessions that sit on consecutive days', () => {
    const stacked = [
      { id: 'q1', date: addDays(TODAY, 1), sport: 'running', prescribed_duration_minutes: 50, prescribed_intensity_zone: 'Z4', status: 'pending' },
      { id: 'q2', date: addDays(TODAY, 2), sport: 'running', prescribed_duration_minutes: 50, prescribed_intensity_zone: 'Z4', status: 'pending' },
    ];
    const proposal = proposeAdaptation({
      adaptation: {
        ...adaptation,
        classification: { state: 'maintaining', confidence: 'moderate', explanation: '', basis: [] },
      },
      upcoming: stacked,
      today: TODAY,
      tier: 'moderate',
      startCtl: 50,
      startAtl: 48,
    });
    expect(proposal.decision).toBe('redistribute');
    expect(proposal.proposals[0].change_kind).toBe('redistribute');
    expect(proposal.proposals[0].proposed.intensity_zone).toBe('Z3');
  });
});