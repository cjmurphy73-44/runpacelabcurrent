// OAuth callback pages must not reflect an untrusted request header into HTML.
// Only these public app origins are valid destinations for "Back to settings".
const ALLOWED_APP_HOSTS = new Set([
  'trainpacelab.com', 'www.trainpacelab.com', 'trainpacelab.base44.app',
]);
const DEFAULT = 'https://trainpacelab.com';
export function verifiedAppOrigin(
  supplied: unknown,
  registeredRedirect: unknown,
): string {
  for (const value of [supplied, registeredRedirect]) {
    if (typeof value !== 'string' || value.length > 2048) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && ALLOWED_APP_HOSTS.has(url.hostname) &&
          !url.username && !url.password && !url.port) {
        return url.origin;
      }
    } catch { /* ignore malformed supplied origin */ }
  }
  return DEFAULT;
}
