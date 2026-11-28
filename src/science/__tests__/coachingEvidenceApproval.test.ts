import { describe, expect, it } from 'vitest';
import { buildCoachingEvidence } from '../../../base44/shared/coachingEvidence';
import { signPlanProposal, verifyPlanProposal } from '../../../base44/shared/planProposalSignature';

const secret = 'synthetic-test-only-signing-secret-1234567890';
const proposal = {
  id: 'plan-session-1', expected_date: '2026-12-02',
  expected_duration_minutes: 60, expected_intensity_zone: 'Z3',
  new_duration_minutes: 40, new_intensity_zone: 'Z2',
};
describe('signed athlete plan proposals', () => {
  it('authorizes the unchanged proposal for the correct athlete within its lifetime', async () => {
    const signed = await signPlanProposal(secret, 'athlete-user-A', 'athlete-A', proposal, 1000);
    expect(await verifyPlanProposal(secret, 'athlete-user-A', 'athlete-A',
      { ...proposal, ...signed }, 2000)).toBe(true);
  });
  it('rejects tampering, foreign identity and expiry', async () => {
    const signed = await signPlanProposal(secret, 'user-A', 'athlete-A', proposal, 1000);
    const p = { ...proposal, ...signed };
    expect(await verifyPlanProposal(secret, 'user-A', 'athlete-A',
      { ...p, new_duration_minutes: 90 }, 2000)).toBe(false);
    expect(await verifyPlanProposal(secret, 'user-B', 'athlete-A', p, 2000)).toBe(false);
    expect(await verifyPlanProposal(secret, 'user-A', 'athlete-B', p, 2000)).toBe(false);
    expect(await verifyPlanProposal(secret, 'user-A', 'athlete-A', p, 601001)).toBe(false);
    expect(await verifyPlanProposal('short', 'user-A', 'athlete-A', p, 2000)).toBe(false);
  });
});
describe('private, observational coaching context', () => {
  it('never propagates health journal fields or unsupported baseline claims', () => {
    const evidence = buildCoachingEvidence([{
      id: 'workout1', date: '2026-11-29', sport: 'running',
      duration_minutes: 42, athlete_id: 'A', private_journal: 'SECRET',
    }], [{ date: '2026-11-29', hrv: 62, menstrual_notes: 'SECRET' }], '2026-11-29');
    expect(evidence.state).toBe('observational_only');
    expect(JSON.stringify(evidence)).not.toContain('SECRET');
    expect(evidence.state === 'observational_only' && evidence.recovery_observations.hrv.state).toBe('insufficient_personal_baseline');
  });
  it('returns unavailable on invalid history', () => {
    expect(buildCoachingEvidence(null, [], '2026-11-29').state).toBe('unavailable');
  });
});
