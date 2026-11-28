import { describe, it, expect } from 'vitest';
import { validateAthleteApproval } from '../../../base44/shared/athletePlanApproval';

const pending = [{
  id: 'sessionA', status: 'pending', date: '2026-12-01',
  prescribed_duration_minutes: 60, prescribed_intensity_zone: 'Z3', sport: 'running',
}];
const approved = {
  id: 'sessionA', expected_date: '2026-12-01',
  expected_duration_minutes: 60, expected_intensity_zone: 'Z3',
  new_duration_minutes: 45, new_intensity_zone: 'Z2',
  rationale: 'Proposed reduction, subject to athlete approval',
};

describe('athlete plan approval contract', () => {
  it('accepts an explicit fresh, bounded athlete selection', () => {
    const result = validateAthleteApproval([approved], pending);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.updates).toEqual([{
      id: 'sessionA', prescribed_duration_minutes: 45,
      prescribed_intensity_zone: 'Z2',
      rationale_text: approved.rationale, status: 'modified',
    }]);
  });
  it('rejects missing selection and duplicate IDs', () => {
    expect(validateAthleteApproval([], pending).ok).toBe(false);
    expect(validateAthleteApproval([approved, approved], pending).ok).toBe(false);
  });
  it('rejects stale session snapshots', () => {
    expect(validateAthleteApproval([{ ...approved, expected_duration_minutes: 70 }], pending))
      .toMatchObject({ ok: false, reason: 'stale_session' });
  });
  it('rejects non-pending and unrelated sessions', () => {
    expect(validateAthleteApproval([approved], [{ ...pending[0], status: 'completed' }]).ok).toBe(false);
    expect(validateAthleteApproval([{ ...approved, id: 'other' }], pending).ok).toBe(false);
  });
  it('rejects out-of-range and unsupported changes atomically', () => {
    expect(validateAthleteApproval([{ ...approved, new_duration_minutes: 999 }], pending).ok).toBe(false);
    expect(validateAthleteApproval([{ ...approved, new_intensity_zone: 'Z99' }], pending).ok).toBe(false);
  });
});
