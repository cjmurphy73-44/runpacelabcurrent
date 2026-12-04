import { hmacBase64Url } from './oauth.ts';

const STATE_TTL_MS = 10 * 60_000;
const verifierFor = (payload: string, secret: string) =>
  hmacBase64Url('garmin-pkce:' + payload, secret);

export async function startGarminAuthorization(athleteId: string, secret: string, now = Date.now()) {
  const payload = [athleteId, now + STATE_TTL_MS, crypto.randomUUID()].join('.');
  const signature = await hmacBase64Url('garmin-state:' + payload, secret);
  const verifier = await verifierFor(payload, secret);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return { state: payload + '.' + signature, challenge };
}

export async function readGarminAuthorization(state: string, secret: string, now = Date.now()) {
  const parts = state.split('.');
  if (parts.length !== 4) return null;
  const [athleteId, expires, nonce, signature] = parts;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(athleteId) || !/^\d{13}$/.test(expires) ||
      !/^[a-f0-9-]{36}$/.test(nonce) || !/^[A-Za-z0-9_-]{43}$/.test(signature) ||
      Number(expires) <= now || Number(expires) > now + STATE_TTL_MS) return null;
  const payload = parts.slice(0, 3).join('.');
  const expected = await hmacBase64Url('garmin-state:' + payload, secret);
  let mismatch = 0;
  for (let index = 0; index < expected.length; index++) {
    mismatch |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
  }
  if (mismatch) return null;
  return { athleteId, verifier: await verifierFor(payload, secret) };
}
