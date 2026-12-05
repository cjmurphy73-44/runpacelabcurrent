// base44/shared/urlGuard.ts
// SSRF defense for server-side fetches of user-supplied file URLs.
// Rejects non-https, loopback/private/link-local/CGNAT/reserved IPv4 ranges,
// IPv6 forms (ULA, link-local, multicast, IPv4-mapped / IPv4-compatible,
// NAT64, 6to4), non-canonical numeric host aliases and single-label hostnames
// before any fetch() is issued.

function parseIPv4(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  return octets.every((n) => n <= 255) ? octets : null;
}

function isBlockedIPv4(octets: number[]): boolean {
  const [a, b] = octets;
  return (
    a === 0 || // 0.0.0.0/8 "this network"
    a === 10 || // 10.0.0.0/8 private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 CGNAT
    (a === 169 && b === 254) || // link-local + cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 private
    (a === 192 && b === 168) || // 192.168.0.0/16 private
    (a === 192 && b === 0) || // 192.0.0.0/24 + 192.0.2.0/24 reserved/docs
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 benchmarking
    (a === 198 && b === 51) || // 198.51.100.0/24 docs
    (a === 203 && b === 0) || // 203.0.113.0/24 docs
    a >= 224 // multicast (224/4) + reserved (240/4) + broadcast
  );
}

// Expands an IPv6 literal (brackets and zone id already stripped) into 8 hextets.
function parseIPv6(raw: string): number[] | null {
  const host = raw.split('%')[0];
  if (!host || !host.includes(':')) return null;
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const read = (part: string): number[] | null => {
    if (!part) return [];
    const groups = part.split(':');
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = read(halves[0]);
  const tail = halves.length === 2 ? read(halves[1]) : [];
  if (!head || !tail) return null;
  if (halves.length === 2) {
    const fill = 8 - head.length - tail.length;
    if (fill < 1) return null;
    return [...head, ...new Array(fill).fill(0), ...tail];
  }
  return head.length === 8 ? head : null;
}

function isBlockedIPv6(h: number[]): boolean {
  const allZero = h.every((n) => n === 0);
  if (allZero) return true; // :: unspecified
  // IPv4-compatible (::a.b.c.d) and IPv4-mapped (::ffff:a.b.c.d) — never a real
  // public file host, and both can encode loopback/private IPv4.
  if (h.slice(0, 5).every((n) => n === 0) && (h[5] === 0 || h[5] === 0xffff)) return true;
  if (h[0] === 0x64 && h[1] === 0xff9b) return true; // NAT64 64:ff9b::/96
  if (h[0] === 0x2002) return true; // 6to4, embeds IPv4
  if (h[0] === 0x2001 && h[1] === 0) return true; // Teredo 2001:0000::/32
  if ((h[0] & 0xfe00) === 0xfc00) return true; // ULA fc00::/7
  if ((h[0] & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((h[0] & 0xffc0) === 0xfec0) return true; // deprecated site-local
  if ((h[0] & 0xff00) === 0xff00) return true; // multicast ff00::/8
  if (h[0] === 0x2001 && h[1] === 0xdb8) return true; // documentation 2001:db8::/32
  return false;
}

export function assertSafeFileUrl(raw: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'file_url is not a valid URL' };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, reason: 'file_url must use https' };
  }
  let host = url.hostname.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (!host) return { ok: false, reason: 'file_url host not allowed' };

  // IPv6 literal (bracketed in the URL) — validate every form, not just prefixes.
  if (host.includes(':')) {
    const parsed = parseIPv6(host);
    if (!parsed || isBlockedIPv6(parsed)) return { ok: false, reason: 'file_url host not allowed' };
    return { ok: true, url };
  }

  // Dotted IPv4 (the URL parser already normalizes decimal/octal/hex aliases such
  // as 2130706433 or 0x7f000001 to this form before we see them).
  const v4 = parseIPv4(host);
  if (v4) {
    if (isBlockedIPv4(v4)) return { ok: false, reason: 'file_url host not allowed' };
    return { ok: true, url };
  }

  // A numeric-looking host that is not a valid dotted IPv4 is a malformed alias.
  if (/^[0-9.]+$/.test(host)) return { ok: false, reason: 'file_url host not allowed' };

  // Named host: reject loopback, single-label (internal) names and metadata hosts.
  if (
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal'
  ) {
    return { ok: false, reason: 'file_url host not allowed' };
  }

  return { ok: true, url };
}