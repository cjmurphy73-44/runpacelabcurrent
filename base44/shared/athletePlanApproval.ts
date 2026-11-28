import { validateAdjustments } from './planValidation.ts';

/** Pure gate: explicit selection, fresh snapshot and all-or-nothing validation. */
export function validateAthleteApproval(input: unknown, upcoming: any[]) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 3) {
    return { ok: false as const, reason: 'selection_required', updates: [] };
  }
  const ids = input.map((item: any) => item?.id);
  if (ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length) {
    return { ok: false as const, reason: 'duplicate_or_invalid_ids', updates: [] };
  }
  for (const item of input) {
    const session = upcoming.find(s => s.id === item.id);
    if (!session || session.status !== 'pending' ||
        session.date !== item.expected_date ||
        session.prescribed_duration_minutes !== item.expected_duration_minutes ||
        (session.prescribed_intensity_zone || '') !== item.expected_intensity_zone) {
      return { ok: false as const, reason: 'stale_session', updates: [] };
    }
  }
  const validation = validateAdjustments(input, upcoming);
  if (validation.rejected.length || validation.accepted.length !== input.length) {
    return { ok: false as const, reason: 'invalid_adjustment', updates: [] };
  }
  return { ok: true as const, reason: null, updates: validation.accepted };
}
