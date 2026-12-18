// base44/shared/corosRecovery.ts
// COROS recovery pull + parse, shared by the on-demand recovery sync, the scheduled
// sync and the diagnostic action. Kept out of the function entrypoint so the parsing
// rules can be exercised directly against recorded provider output.
//
// Three things this module fixes compared with the first integration:
//   1. Tool names and arguments are negotiated, not assumed. Resting heart rate worked
//      with `{ days }`; HRV and sleep were asked with a date range the provider may
//      reject, and sleep was asked of a tool (`querySleepOverview`) that is not in the
//      provider's tool list.
//   2. Parsing does not depend on one exact label or line break. Each signal harvests
//      several label variants inside a date block, and JSON payloads are read too.
//   3. Every signal reports its own status: ok / empty / unavailable / failed. A failed
//      signal never aborts the others, and a genuinely absent value is never invented.

import { mcpToolCall, mcpPost, COROS_MCP_PROTOCOL_VERSION } from './corosMcp.ts';

export type SignalStatus = 'ok' | 'empty' | 'unavailable' | 'failed';

export interface SignalReport {
  signal: string;
  label: string;
  status: SignalStatus;
  tool: string | null;
  dates: number;
  error?: string;
}

/** One day's recovery as COROS reported it. Only fields the provider actually sent. */
export interface CorosRecoveryDay {
  date: string;
  hrv?: number | null;
  resting_hr?: number | null;
  sleep_score?: number | null;
  sleep_duration_hours?: number | null;
  stress_score?: number | null;
  provider_readiness_score?: number | null;
}

export interface CorosRecoveryPull {
  byDate: Map<string, CorosRecoveryDay>;
  signals: SignalReport[];
  toolErrors: string[];
  tools_available: string[] | null;
}

// ---- text + block helpers ----

/**
 * Some COROS tools return their text report JSON-encoded (a quoted string with escaped
 * newlines), others return it raw. Unquote it so a report always arrives with real line
 * breaks; otherwise every date sits inside one line and no block can be split.
 */
export function unwrapReportText(value: string): string {
  if (typeof value !== 'string' || !value) return '';
  let text = value;
  const trimmed = text.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') text = parsed;
    } catch { /* not a JSON string */ }
  }
  if (text.includes('\\n') && !text.includes('\n')) text = text.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  return text;
}

/** Join every text/content part of an MCP tool result (the old code read only [0]). */
export function mcpText(result: any): string {
  if (!result) return '';
  const parts: string[] = [];
  const content = Array.isArray(result.content) ? result.content : [];
  for (const item of content) {
    if (typeof item?.text === 'string') parts.push(unwrapReportText(item.text));
    else if (typeof item?.resource?.text === 'string') parts.push(unwrapReportText(item.resource.text));
  }
  if (!parts.length && result.structuredContent) parts.push(JSON.stringify(result.structuredContent));
  return parts.join('\n');
}

// A block header is a date at the start of a line, either alone or followed by a colon.
// A title such as "Sleep HRV — 2026-12-04 to 2026-12-10" carries two dates mid-line and is
// not a record: treating it as one used to steal that date from the real record below it.
const DATE_HEADER = /^\s*(\d{4}-\d{2}-\d{2})(?=\s*[:：]|\s*$)/;
const DATE_WITH_COLON = /(\d{4}-\d{2}-\d{2})\s*[:：]/g;

/**
 * Split a provider text report into one block per calendar date. Handles the usual
 * "one date per line" layout and the single-line "2026-12-09: 52 bpm; 2026-12-08: 51"
 * layout, because the report format is not contractual.
 */
export function splitDateBlocks(text: string): { date: string; block: string }[] {
  if (!text) return [];
  const out: { date: string; block: string }[] = [];
  let current: { date: string; block: string } | null = null;
  let multiDateLine = false;
  for (const line of text.split('\n')) {
    if ((line.match(DATE_WITH_COLON) || []).length > 1) multiDateLine = true;
    const m = line.match(DATE_HEADER);
    if (m) {
      if (current) out.push(current);
      current = { date: m[1], block: `${line}\n` };
    } else if (current) {
      current.block += `${line}\n`;
    }
  }
  if (current) out.push(current);
  if (out.length && !multiDateLine) return out;

  // Several dated records share a line: split wherever a date-and-colon begins.
  const split: { date: string; block: string }[] = [];
  for (const part of text.split(/(?=\d{4}-\d{2}-\d{2}\s*[:：])/)) {
    const m = part.match(DATE_HEADER);
    if (m) split.push({ date: m[1], block: part });
  }
  return split.length ? split : out;
}

function toNumber(value: any): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function firstMatch(block: string, patterns: RegExp[]): number | null {
  for (const re of patterns) {
    const m = block.match(re);
    if (m) {
      const n = toNumber(m[1]);
      if (n != null) return n;
    }
  }
  return null;
}

// ---- per-signal parsing (text) ----

const HRV_PATTERNS = [
  /\bHRV\s*(?:Average|Avg\.?|Mean)\s*[:\-=]?\s*(\d+(?:\.\d+)?)\s*(?:ms|milliseconds)?/i,
  /\b(?:Average|Avg\.?|Mean)\s*HRV\s*[:\-=]?\s*(\d+(?:\.\d+)?)/i,
  /\bRMSSD\s*[:\-=]?\s*(\d+(?:\.\d+)?)/i,
  // A bare "HRV" needs its unit, so a "HRV 7d Avg" summary line is never read as today's value.
  /\bHRV\s*[:\-=]\s*(\d+(?:\.\d+)?)\s*ms\b/i,
];

const RESTING_HR_PATTERNS = [
  /\bResting\s*(?:Heart\s*Rate|HR)\s*[:\-=]?\s*(\d{2,3})\s*bpm?/i,
  /\bRHR\s*[:\-=]?\s*(\d{2,3})\s*bpm?/i,
  // The provider's original format: "2026-12-09: 52 bpm".
  /^\s*\d{4}-\d{2}-\d{2}\s*[:\-]?\s*(\d{2,3})\s*bpm/im,
  /\b(\d{2,3})\s*bpm\b/i,
];

const SLEEP_SCORE_PATTERNS = [
  /\bSleep\s*(?:Quality\s*)?Score\s*[:\-=]?\s*(\d{1,3})/i,
  /\bSleep\s*Performance\s*[:\-=]?\s*(\d{1,3})/i,
];

// Label and value are matched together, so a "Sleep Score" line can never be read as a
// duration and a duration is only read from the line that actually carries it.
const SLEEP_DURATION_RE =
  /(?:Daily\s*Sleep|Total\s*Sleep(?:\s*Time)?|Sleep\s*Duration|Sleep\s*Time|Asleep|Main\s*Sleep|Sleep)\s*(?:\(asleep\))?\s*[:\-=]?\s*(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\s*(?:(\d+)\s*m(?:in|ins|inutes?)?)?|(\d{2,4})\s*m(?:in|ins|inutes?)|(\d{1,2}):(\d{2}))/i;

const STRESS_PATTERNS = [
  /\b(?:Average|Avg\.?)\s*Stress\s*[:\-=]?\s*(\d{1,3})/i,
  /\bStress\s*(?:Level|Score)\s*[:\-=]?\s*(\d{1,3})/i,
];

const RECOVERY_PATTERNS = [
  /\bRecovery\s*(?:Score|Status)?\s*[:\-=]?\s*(\d{1,3})\s*%?/i,
];

/** "7h 32min", "7.5 h", "452 min", "7:32" — all become hours, or null when absent. */
export function parseSleepHours(block: string): number | null {
  const m = block.match(SLEEP_DURATION_RE);
  if (!m) return null;
  const round = (hours: number) => Math.round(hours * 100) / 100;
  if (m[1] != null) {
    const hours = Number(m[1]);
    const minutes = m[2] ? Number(m[2]) : 0;
    return Number.isFinite(hours) ? round(hours + minutes / 60) : null;
  }
  if (m[3] != null) return round(Number(m[3]) / 60);
  if (m[4] != null) return round(Number(m[4]) + Number(m[5]) / 60);
  return null;
}

export function parseHrvSignal(text: string): Map<string, Partial<CorosRecoveryDay>> {
  return scalarSignal(text, (block) => firstMatch(block, HRV_PATTERNS), 'hrv');
}

export function parseRestingHrSignal(text: string): Map<string, Partial<CorosRecoveryDay>> {
  return scalarSignal(text, (block) => firstMatch(block, RESTING_HR_PATTERNS), 'resting_hr');
}

export function parseStressSignal(text: string): Map<string, Partial<CorosRecoveryDay>> {
  return scalarSignal(text, (block) => firstMatch(block, STRESS_PATTERNS), 'stress_score');
}

export function parseRecoveryScoreSignal(text: string): Map<string, Partial<CorosRecoveryDay>> {
  return scalarSignal(text, (block) => firstMatch(block, RECOVERY_PATTERNS), 'provider_readiness_score');
}

export function parseSleepSignal(text: string): Map<string, Partial<CorosRecoveryDay>> {
  const out = new Map<string, Partial<CorosRecoveryDay>>();
  for (const { date, block } of splitDateBlocks(text)) {
    if (out.has(date)) continue;
    const score = firstMatch(block, SLEEP_SCORE_PATTERNS);
    const hours = parseSleepHours(block);
    if (score == null && hours == null) continue;
    out.set(date, { sleep_score: score, sleep_duration_hours: hours });
  }
  return out;
}

function scalarSignal(
  text: string,
  read: (block: string) => number | null,
  field: keyof CorosRecoveryDay,
): Map<string, Partial<CorosRecoveryDay>> {
  const out = new Map<string, Partial<CorosRecoveryDay>>();
  for (const { date, block } of splitDateBlocks(text)) {
    // The first record for a date wins. COROS repeats a date in a later time-series section
    // whose raw samples must never replace the assessment average above it.
    if (out.has(date)) continue;
    const value = read(block);
    if (value == null) continue;
    out.set(date, { [field]: value } as Partial<CorosRecoveryDay>);
  }
  return out;
}

// ---- per-signal parsing (JSON) ----
// The same tools sometimes answer with a JSON document rather than a text report.
// Keys are harvested defensively; anything absent stays absent.

function jsonDate(record: any): string | null {
  const raw = record?.date ?? record?.day ?? record?.calendarDate ?? record?.happenDay
    ?? record?.startDate ?? record?.timestamp ?? record?.startTime;
  if (raw == null) return null;
  const m = String(raw).match(/\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : null;
}

function recordsOf(value: any): any[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['records', 'data', 'list', 'items', 'activities', 'result']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [value];
}

export function parseJsonSignal(text: string): Map<string, Partial<CorosRecoveryDay>> | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  let parsed: any;
  try { parsed = JSON.parse(trimmed); } catch { return null; }
  const out = new Map<string, Partial<CorosRecoveryDay>>();
  for (const record of recordsOf(parsed)) {
    const date = jsonDate(record);
    if (!date) continue;
    const day: Partial<CorosRecoveryDay> = {};
    const hrv = toNumber(record.hrv ?? record.hrvAvg ?? record.avgHrv ?? record.hrvAverage
      ?? record.rmssd ?? record.hrvMs ?? record.value);
    if (hrv != null) day.hrv = hrv;
    const rhr = toNumber(record.restingHr ?? record.restingHeartRate ?? record.resting_hr
      ?? record.rhr ?? record.restingHeartRateValue);
    if (rhr != null) day.resting_hr = rhr;
    const score = toNumber(record.sleepScore ?? record.sleep_score ?? record.sleepQualityScore);
    if (score != null) day.sleep_score = score;
    const seconds = toNumber(record.sleepDurationSeconds ?? record.sleepTimeSeconds ?? record.totalSleepSeconds);
    const hours = seconds != null ? seconds / 3600 : toNumber(record.sleepDurationHours ?? record.sleep_duration_hours ?? record.sleepHours);
    if (hours != null) day.sleep_duration_hours = Math.round(hours * 100) / 100;
    const stress = toNumber(record.stress ?? record.avgStress ?? record.stressScore ?? record.stress_score);
    if (stress != null) day.stress_score = stress;
    const recovery = toNumber(record.recovery ?? record.recoveryScore ?? record.recovery_score);
    if (recovery != null) day.provider_readiness_score = recovery;
    if (Object.keys(day).length) out.set(date, day);
  }
  return out.size ? out : null;
}

/** Parse a signal response, JSON first, then that signal's own text readers. */
export function parseForSignal(
  parseText: (text: string) => Map<string, Partial<CorosRecoveryDay>>,
  text: string,
): Map<string, Partial<CorosRecoveryDay>> {
  if (!text) return new Map();
  return parseJsonSignal(text) ?? parseText(text);
}

// ---- window ----

export function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

export function recoveryWindow(today: string, days: number): { start: string; end: string; days: number } {
  const bounded = Math.min(90, Math.max(7, Math.round(Number(days) || 30)));
  return { start: shiftDate(today, -(bounded - 1)), end: today, days: bounded };
}

const compact = (date: string) => date.replace(/-/g, '');

// ---- pull ----

interface SignalSpec {
  key: string;
  label: string;
  tools: string[];
  parse: (text: string) => Map<string, Partial<CorosRecoveryDay>>;
}

const SIGNAL_SPECS: SignalSpec[] = [
  { key: 'hrv', label: 'HRV', tools: ['querySleepHrv', 'queryHrv', 'queryHrvData'], parse: parseHrvSignal },
  { key: 'resting_hr', label: 'Resting heart rate', tools: ['queryRestingHeartRate'], parse: parseRestingHrSignal },
  { key: 'sleep', label: 'Sleep', tools: ['querySleepData', 'querySleepOverview', 'querySleep'], parse: parseSleepSignal },
  { key: 'stress', label: 'Stress', tools: ['queryStressLevel'], parse: parseStressSignal },
];

/** Tool inventory, so a missing tool is reported as unavailable rather than failed. */
export async function listCorosToolNames(token: string): Promise<string[]> {
  const init = await mcpPost(token, null, {
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: {
      protocolVersion: COROS_MCP_PROTOCOL_VERSION, capabilities: {},
      clientInfo: { name: 'TrainPaceLab', version: '1.0' },
    },
  });
  if (!init.json?.result) throw new Error('coros_discovery_unavailable');
  await mcpPost(token, init.sessionId, { jsonrpc: '2.0', method: 'notifications/initialized' }, false);
  const names: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 5; page++) {
    const listing = await mcpPost(token, init.sessionId, {
      jsonrpc: '2.0', id: 2 + page, method: 'tools/list', params: cursor ? { cursor } : {},
    });
    const tools = listing.json?.result?.tools;
    if (!Array.isArray(tools)) throw new Error('coros_discovery_unavailable');
    for (const tool of tools) if (typeof tool?.name === 'string') names.push(tool.name);
    const next = listing.json?.result?.nextCursor;
    if (!next || typeof next !== 'string' || next === cursor) break;
    cursor = next;
  }
  return names;
}

function looksUnavailable(message: string): boolean {
  return /unknown tool|no such tool|not found|unknown method|invalid tool|does not exist/i.test(message || '');
}

export interface PullOptions {
  today: string;
  days?: number;
  toolsAvailable?: string[] | null;
  /** Skip the tool inventory call when the caller already has it. */
  skipDiscovery?: boolean;
}

export async function pullCorosRecovery(
  token: string,
  options: PullOptions,
): Promise<CorosRecoveryPull> {
  const window = recoveryWindow(options.today, options.days ?? 30);
  let toolsAvailable = options.toolsAvailable ?? null;
  const toolErrors: string[] = [];
  if (!toolsAvailable && !options.skipDiscovery) {
    try { toolsAvailable = await listCorosToolNames(token); }
    catch (e: any) { toolErrors.push(`tools/list: ${e?.message || 'unavailable'}`); }
  }

  const argVariants = [
    { days: window.days },
    { startDate: compact(window.start), endDate: compact(window.end), days: window.days },
  ];

  const byDate = new Map<string, CorosRecoveryDay>();
  const signals: SignalReport[] = [];

  for (const spec of SIGNAL_SPECS) {
    const known = toolsAvailable ? spec.tools.filter((t) => toolsAvailable!.includes(t)) : spec.tools;
    if (toolsAvailable && known.length === 0) {
      signals.push({
        signal: spec.key, label: spec.label, status: 'unavailable', tool: null, dates: 0,
        error: `No COROS tool for ${spec.label.toLowerCase()} in this account's tool list.`,
      });
      continue;
    }
    let parsed = new Map<string, Partial<CorosRecoveryDay>>();
    let usedTool: string | null = null;
    const errors: string[] = [];
    let called = false;

    for (const tool of known) {
      for (const args of argVariants) {
        called = true;
        try {
          const text = mcpText(await mcpToolCall(token, tool, args));
          const candidate = parseForSignal(spec.parse, text);
          if (candidate.size) { parsed = candidate; usedTool = tool; break; }
        } catch (e: any) {
          errors.push(`${tool}: ${e?.message || 'failed'}`);
          if (looksUnavailable(e?.message || '')) break;
        }
      }
      if (parsed.size) break;
    }

    for (const [date, partial] of parsed) {
      byDate.set(date, { ...(byDate.get(date) || { date }), ...partial, date });
    }

    if (parsed.size) {
      signals.push({ signal: spec.key, label: spec.label, status: 'ok', tool: usedTool, dates: parsed.size });
    } else if (errors.length) {
      const message = errors.join('; ');
      toolErrors.push(...errors);
      signals.push({
        signal: spec.key, label: spec.label,
        status: looksUnavailable(message) ? 'unavailable' : 'failed',
        tool: null, dates: 0, error: message.slice(0, 300),
      });
    } else {
      signals.push({
        signal: spec.key, label: spec.label, status: called ? 'empty' : 'unavailable',
        tool: null, dates: 0,
        error: called ? 'The provider answered but reported no dated values.' : undefined,
      });
    }
  }

  // Today's recovery score is a single current value, not a dated series.
  try {
    const text = mcpText(await mcpToolCall(token, 'queryRecoveryStatus', {}));
    const value = firstMatch(text, RECOVERY_PATTERNS);
    if (value != null) {
      byDate.set(window.end, {
        ...(byDate.get(window.end) || { date: window.end }),
        provider_readiness_score: value,
        date: window.end,
      });
      signals.push({ signal: 'recovery', label: 'Recovery score', status: 'ok', tool: 'queryRecoveryStatus', dates: 1 });
    } else {
      signals.push({
        signal: 'recovery', label: 'Recovery score', status: 'empty', tool: 'queryRecoveryStatus', dates: 0,
        error: 'The provider answered but reported no recovery percentage.',
      });
    }
  } catch (e: any) {
    const message = `queryRecoveryStatus: ${e?.message || 'failed'}`;
    toolErrors.push(message);
    signals.push({
      signal: 'recovery', label: 'Recovery score',
      status: looksUnavailable(message) ? 'unavailable' : 'failed',
      tool: null, dates: 0, error: message.slice(0, 300),
    });
  }

  return { byDate, signals, toolErrors, tools_available: toolsAvailable };
}