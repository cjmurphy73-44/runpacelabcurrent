// base44/shared/jsonReply.ts
// The HTTP envelope shared by the athlete-intelligence handlers: a private,
// no-store JSON reply, a tolerant first-row reader for SDK envelopes, and the
// stored-record reuse rule. Kept in one place so every handler answers with the
// same headers and the same cache semantics.

export const NO_STORE = { 'Cache-Control': 'private, no-store' };

export function jsonReply(body: any, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export function firstRow(response: any) {
  if (Array.isArray(response)) return response[0] ?? null;
  if (Array.isArray(response?.data)) return response.data[0] ?? null;
  return null;
}

/** A stored record is reused only for the same assessment day and inside its TTL. */
export function reusableStored(stored: any, today: string, refresh: boolean, hours: number) {
  if (!stored || refresh) return false;
  if (stored.as_of !== today) return false;
  const generated = Date.parse(stored.generated_at ?? '');
  if (!Number.isFinite(generated)) return false;
  return Date.now() - generated < hours * 3_600_000;
}