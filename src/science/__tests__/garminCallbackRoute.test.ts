// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_REDIRECT_URI } from '../../../base44/shared/garminAuth';

const index = readFileSync('index.html', 'utf8');
const bootstrap = index.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
const registeredPath = '/api/garmin/oauth/callback';

function open(pathname: string, search: string) {
  const location = { pathname, search, replace: vi.fn() };
  const history = { replaceState: vi.fn() };
  const head = { appendChild: vi.fn() };
  runInNewContext(bootstrap, {
    window: { location }, history, URLSearchParams, document: { head, createElement: () => ({}) },
  });
  return { location, history, head };
}

describe('registered Garmin callback entry point', () => {
  it('hands the registered URL to Base44 and removes the credentials from the SPA location first', () => {
    expect(new URL(DEFAULT_REDIRECT_URI).pathname).toBe(registeredPath);
    const result = open(registeredPath, '?code=a%2Bb&state=example&error_description=private&return_url=https://other.example');
    expect(result.location.replace).toHaveBeenCalledExactlyOnceWith('/functions/garminSync?code=a%2Bb&state=example');
    expect(result.history.replaceState).toHaveBeenCalledExactlyOnceWith(null, '', registeredPath);
    expect(result.history.replaceState.mock.invocationCallOrder[0]).toBeLessThan(result.location.replace.mock.invocationCallOrder[0]);
    expect(result.head.appendChild).toHaveBeenCalledWith({name:'referrer',content:'no-referrer'});
  });
  it('leaves ordinary app routes alone and drops duplicate callback parameters', () => {
    expect(open('/app', '?code=example').location.replace).not.toHaveBeenCalled();
    expect(open(registeredPath,'?code=a&code=b&error=access_denied').location.replace)
      .toHaveBeenCalledExactlyOnceWith('/functions/garminSync?error=access_denied');
  });
});
