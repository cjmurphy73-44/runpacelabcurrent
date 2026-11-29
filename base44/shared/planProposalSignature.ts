// Short-lived, owner-bound signed proposals. The key must be present in the
// server environment; do not ship the key to the browser or log its value.
const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer))
  .map(v => v.toString(16).padStart(2, '0')).join('');
function payload(userId: string, athleteId: string, proposal: any, expiresAt: number) {
  const keys = ['id', 'expected_date', 'expected_duration_minutes',
    'expected_intensity_zone', 'new_duration_minutes', 'new_intensity_zone', 'rationale'];
  return JSON.stringify([userId, athleteId, expiresAt, ...keys.map(k => proposal?.[k] ?? null)]);
}
async function mac(key: string, message: string) {
  const imported = await crypto.subtle.importKey('raw', encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', imported, encoder.encode(message)));
}
export async function signPlanProposal(
  key: string, userId: string, athleteId: string, proposal: any, now = Date.now(),
) {
  if (!key || key.length < 32) throw new Error('Proposal signing unavailable');
  const expires_at = now + 10 * 60_000;
  const signature = await mac(key, payload(userId, athleteId, proposal, expires_at));
  return { expires_at, signature };
}
export async function verifyPlanProposal(
  key: string, userId: string, athleteId: string, proposal: any, now = Date.now(),
) {
  const expires = proposal?.expires_at;
  if (!key || key.length < 32 || !Number.isSafeInteger(expires) ||
    expires < now || expires > now + 10 * 60_000 ||
    typeof proposal?.signature !== 'string' || !/^[0-9a-f]{64}$/.test(proposal.signature)) return false;
  const expected = await mac(key, payload(userId, athleteId, proposal, expires));
  // Compare bytes in constant time for equal-length signatures.
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= expected.charCodeAt(i) ^ proposal.signature.charCodeAt(i);
  return diff === 0;
}
