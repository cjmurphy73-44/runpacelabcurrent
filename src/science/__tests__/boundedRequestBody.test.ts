// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readBoundedRequestBody } from '../../../base44/shared/boundedRequestBody';

describe('bounded recording bodies', () => {
  const url = 'https://staging.invalid/import';
  it('returns a complete body at the exact limit', async () => {
    const req = new Request(url, { method: 'POST', body: new Uint8Array([1, 2, 3]) });
    expect(await readBoundedRequestBody(req, 3)).toEqual(new Uint8Array([1, 2, 3]));
  });
  it('stops reading an oversized body without relying on Content-Length', async () => {
    const req = new Request(url, { method: 'POST', body: new Uint8Array([1, 2, 3, 4]) });
    expect(req.headers.has('Content-Length')).toBe(false);
    expect(await readBoundedRequestBody(req, 3)).toBeNull();
  });
  it('rejects a declared oversize request before consuming its body', async () => {
    const req = new Request(url, { method: 'POST', headers: { 'Content-Length': '10' }, body: '3' });
    expect(await readBoundedRequestBody(req, 3)).toBeNull();
    expect(req.bodyUsed).toBe(false);
  });
});
