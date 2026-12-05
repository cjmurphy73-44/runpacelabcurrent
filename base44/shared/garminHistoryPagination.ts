// Garmin historical activity page traversal.
// Provider continuation links are untrusted input. Never fetch arbitrary URLs,
// follow redirects, persist incomplete history or silently stop on a page limit.
const MAX_PAGES = 20;
const MAX_RECORDS = 2000;
const MAX_PAGE_BYTES = 2_000_000;

export class GarminHistoryPageError extends Error {
  constructor(message: string, public readonly code: string) { super(message); }
}

function nextLink(payload: any): unknown {
  if (!payload || Array.isArray(payload)) return null;
  return payload.next ?? payload.next_page ?? payload.nextPage ??
    payload.pagination?.next ?? null;
}

export function resolveGarminNextPage(next: unknown, currentUrl: string, firstUrl: string): string {
  if (typeof next !== 'string' || next.length < 1 || next.length > 2048 ||
      /[\u0000-\u001f\u007f]/.test(next)) {
    throw new GarminHistoryPageError('Unsupported Garmin history continuation.', 'unsupported_continuation');
  }
  let target: URL;
  try { target = new URL(next, currentUrl); }
  catch { throw new GarminHistoryPageError('Invalid Garmin history continuation.', 'invalid_continuation'); }
  const root = new URL(firstUrl);
  // Only the exact history endpoint may be revisited, with different query
  // parameters. Never accept cross-origin, insecure, credentialed, fragment,
  // alternate path, or escaped-path links from an untrusted response.
  if (target.protocol !== 'https:' || target.origin !== root.origin ||
      target.pathname !== root.pathname || target.username || target.password ||
      target.hash || target.toString().length > 4096) {
    throw new GarminHistoryPageError('Unsafe Garmin history continuation.', 'unsafe_continuation');
  }
  return target.toString();
}

export async function fetchCompleteGarminHistory(
  endpoint: string,
  accessToken: string,
  request: (url: string, opts: RequestInit) => Promise<Response> = fetch,
): Promise<{ activities: any[]; pages: number }> {
  let initial: URL;
  try { initial = new URL(endpoint); }
  catch { throw new GarminHistoryPageError('Invalid Garmin history endpoint.', 'invalid_endpoint'); }
  if (initial.protocol !== 'https:' || initial.username || initial.password ||
      initial.hash || !initial.pathname.endsWith('/activities')) {
    throw new GarminHistoryPageError('Unsafe Garmin history endpoint.', 'invalid_endpoint');
  }
  const seen = new Set<string>();
  const activities: any[] = [];
  let url = initial.toString();
  for (let page = 0; page < MAX_PAGES; page++) {
    if (seen.has(url)) throw new GarminHistoryPageError('Garmin history repeated a page.', 'pagination_loop');
    seen.add(url);
    let res: Response;
    try { res = await request(url, { headers: { Authorization: `Bearer ${accessToken}` }, redirect: 'error' }); }
    catch { throw new GarminHistoryPageError('Garmin history page could not be retrieved.', 'page_unavailable'); }
    if (!res.ok || res.redirected) throw new GarminHistoryPageError('Garmin history page returned an error.', 'page_unavailable');
    // Fail closed on huge response bodies before JSON parsing.
    const advertised = res.headers.get('Content-Length');
    if (advertised !== null && (!Number.isSafeInteger(Number(advertised)) ||
        Number(advertised) > MAX_PAGE_BYTES)) {
      throw new GarminHistoryPageError('Garmin history response was too large.', 'page_oversized');
    }
    // Enforce the byte limit while streaming: a false/missing Content-Length
    // must not cause res.text() to allocate an arbitrarily large response.
    if (!res.body) throw new GarminHistoryPageError('Garmin history page had no body.', 'invalid_page');
    const reader = res.body.getReader();
    const bytes = new Uint8Array(MAX_PAGE_BYTES);
    let used = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!(value instanceof Uint8Array) || value.length > MAX_PAGE_BYTES - used) {
          await reader.cancel().catch(() => {});
          throw new GarminHistoryPageError('Garmin history response was too large.', 'page_oversized');
        }
        bytes.set(value, used);
        used += value.length;
      }
    } catch (error) {
      if (error instanceof GarminHistoryPageError) throw error;
      throw new GarminHistoryPageError('Garmin history page could not be read.', 'page_unavailable');
    } finally { reader.releaseLock(); }
    const raw = new TextDecoder().decode(bytes.subarray(0, used));
    let data: any;
    try { data = JSON.parse(raw); }
    catch { throw new GarminHistoryPageError('Garmin history response was not JSON.', 'invalid_page'); }
    const rows = Array.isArray(data) ? data : data?.activities ?? data?.items ?? data?.data;
    if (!Array.isArray(rows) || rows.some(r => !r || typeof r !== 'object' || Array.isArray(r))) {
      throw new GarminHistoryPageError('Garmin history page was malformed.', 'invalid_page');
    }
    if (activities.length + rows.length > MAX_RECORDS) {
      throw new GarminHistoryPageError('Garmin history exceeds the bounded import limit.', 'history_limit');
    }
    activities.push(...rows);
    const next = nextLink(data);
    if (next == null || next === '') {
      // Exactly the cap with no continuation is ambiguous: it can be a
      // provider-side truncated list, not proof of full historic coverage.
      if (activities.length === MAX_RECORDS) {
        throw new GarminHistoryPageError('Garmin history reached the record cap.', 'history_limit');
      }
      return { activities, pages: page + 1 };
    }
    if (page === MAX_PAGES - 1) {
      throw new GarminHistoryPageError('Garmin history exceeded its page limit.', 'page_limit');
    }
    url = resolveGarminNextPage(next, url, initial.toString());
  }
  throw new GarminHistoryPageError('Garmin history could not finish.', 'page_limit');
}
