// Access-code paid entitlements may be provisioned only after the database
// confirms an atomic conditional claim. A final used_count readback alone is
// insufficient: a concurrent request could have made the increment.
export function confirmedConditionalClaim(reply: unknown): boolean {
  if (!reply || typeof reply !== 'object') return false;
  const result = reply as Record<string, unknown>;
  // Supported explicit affected-row formats only. Never interpret a generic
  // 'success: true' or a returned collection as proof of a conditional CAS.
  const counts = [result.modifiedCount, result.modified_count,
    result.affectedRows, result.affected_rows];
  return counts.some(n => Number.isSafeInteger(n) && n === 1) &&
    counts.filter(n => Number.isSafeInteger(n)).every(n => n === 1);
}

export async function claimAccessCodeOnce(
  codeStore: any, code: string, entry: any,
): Promise<'claimed'|'unavailable'|'exhausted'> {
  if (!entry || typeof entry.id !== 'string' || !entry.id ||
      !Number.isSafeInteger(entry.used_count) || entry.used_count < 0 ||
      !Number.isSafeInteger(entry.max_uses) || entry.max_uses < 1) return 'unavailable';
  if (entry.used_count >= entry.max_uses) return 'exhausted';
  let result: unknown;
  try {
    result = await codeStore.updateMany(
      {id:entry.id,used_count:entry.used_count},
      {$inc:{used_count:1}},
    );
  } catch { return 'unavailable'; }
  // Unknown SDK response -> do not provision. A possible increment may be
  // consumed, requiring admin reconciliation; it must never grant access on
  // ambiguous evidence.
  if (!confirmedConditionalClaim(result)) return 'unavailable';
  let latest: any;
  try { latest = await codeStore.filter({code}); }
  catch { return 'unavailable'; }
  if (!Array.isArray(latest) || latest.length !== 1 ||
      latest[0].id !== entry.id ||
      latest[0].used_count !== entry.used_count+1 ||
      latest[0].used_count > entry.max_uses) return 'unavailable';
  return 'claimed';
}
