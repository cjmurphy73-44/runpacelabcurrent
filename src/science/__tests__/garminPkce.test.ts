// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readGarminAuthorization, startGarminAuthorization } from '../../../base44/shared/garminPkce';

describe('Garmin OAuth PKCE', () => {
  const secret = 'synthetic-client-secret';
  const now = 1_800_000_000_000;
  it('reconstructs the verifier for the exact SHA-256 challenge only on the server', async () => {
    const start = await startGarminAuthorization('athlete-1', secret, now);
    const callback = await readGarminAuthorization(start.state, secret, now + 1);
    expect(callback?.athleteId).toBe('athlete-1');
    expect(callback?.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(start.challenge).toBe(createHash('sha256').update(callback!.verifier).digest('base64url'));
    expect(start.state).not.toContain(callback!.verifier);
    expect((await startGarminAuthorization('athlete-1', secret, now)).state).not.toBe(start.state);
  });
  it('rejects tampered, expired and legacy state before token exchange', async () => {
    const start = await startGarminAuthorization('athlete-1', secret, now);
    expect(await readGarminAuthorization(start.state.replace('athlete-1','athlete-2'), secret, now)).toBeNull();
    expect(await readGarminAuthorization(start.state, secret, now + 600_000)).toBeNull();
    expect(await readGarminAuthorization('athlete-1.legacy', secret, now)).toBeNull();
  });
});
