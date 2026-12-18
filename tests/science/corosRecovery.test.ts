import { describe, it, expect, vi, beforeEach } from 'vitest';

// The pull negotiates tool names and argument shapes against the provider. Both are
// mocked so a rejection, an unknown tool and a format variant can be reproduced exactly.
const calls: { tool: string; args: any }[] = [];
let toolImpl: (tool: string, args: any) => any = () => ({ content: [{ type: 'text', text: '' }] });
let toolNames: string[] = [];

vi.mock('../../base44/shared/corosMcp.ts', () => ({
  COROS_MCP_PROTOCOL_VERSION: '2025-06-18',
  mcpPost: async (_token: string, _sid: string | null, body: any) => {
    if (body?.method === 'tools/list') {
      return { json: { result: { tools: toolNames.map((name) => ({ name })) } }, sessionId: 's', status: 200, raw: '' };
    }
    return { json: { result: {} }, sessionId: 's', status: 200, raw: '' };
  },
  mcpToolCall: async (_token: string, tool: string, args: any) => {
    calls.push({ tool, args });
    return toolImpl(tool, args);
  },
}));

const {
  mcpText,
  splitDateBlocks,
  parseSleepHours,
  parseHrvSignal,
  parseRestingHrSignal,
  parseSleepSignal,
  parseStressSignal,
  parseJsonSignal,
  recoveryWindow,
  pullCorosRecovery,
} = await import('../../base44/shared/corosRecovery.ts');

const textResult = (text: string) => ({ content: [{ type: 'text', text }] });

beforeEach(() => {
  calls.length = 0;
  toolNames = [];
  toolImpl = () => textResult('');
});

describe('COROS recovery parsing', () => {
  it('reads every content part of a tool result, not only the first', () => {
    const text = mcpText({
      content: [
        { type: 'text', text: 'Recovery summary' },
        { type: 'text', text: '2026-12-09:\nHRV Avg: 62 ms' },
      ],
    });
    expect(text).toContain('Recovery summary');
    expect(text).toContain('HRV Avg: 62 ms');
  });

  it('unwraps a JSON-encoded report so its dates become real lines', () => {
    // queryStressLevel answers with a quoted string carrying escaped newlines.
    const encoded = JSON.stringify('Stress Level — Last 14 days\n\n2026-12-09:\nAverage Stress: 31\n\n2026-12-08:\nAverage Stress: 30');
    const text = mcpText({ content: [{ type: 'text', text: encoded }] });
    expect(text).toContain('\n2026-12-09:');
    const blocks = splitDateBlocks(text);
    expect(blocks.map((b) => b.date)).toEqual(['2026-12-09', '2026-12-08']);
  });

  it('reads the stress report as COROS actually sends it', () => {
    const encoded = JSON.stringify('Stress Level — Last 14 days\n\n2026-12-09:\nAverage Stress: 31\nRelaxed: No data\n\n2026-12-08:\nAverage Stress: 30');
    const map = parseStressSignal(mcpText({ content: [{ type: 'text', text: encoded }] }));
    expect(map.get('2026-12-09')).toEqual({ stress_score: 31 });
    expect(map.get('2026-12-08')).toEqual({ stress_score: 30 });
  });

  it('splits one-date-per-line and single-line reports into the same blocks', () => {
    const multiline = splitDateBlocks('2026-12-09:\n  HRV Avg: 62 ms\n2026-12-08:\n  HRV Avg: 58 ms');
    const singleline = splitDateBlocks('2026-12-09: 62 ms; 2026-12-08: 58 ms');
    expect(multiline.map((b) => b.date)).toEqual(['2026-12-09', '2026-12-08']);
    expect(singleline.map((b) => b.date)).toEqual(['2026-12-09', '2026-12-08']);
  });

  it('harvests HRV label variants and never reads the rolling average as today', () => {
    const variants = parseHrvSignal(
      [
        '2026-12-09:', '  HRV Avg: 62 ms',
        '2026-12-08:', '  Average HRV: 61',
        '2026-12-07:', '  RMSSD: 58 ms',
        '2026-12-06:', '  HRV: 55 ms',
      ].join('\n'),
    );
    expect(variants.get('2026-12-09')).toEqual({ hrv: 62 });
    expect(variants.get('2026-12-08')).toEqual({ hrv: 61 });
    expect(variants.get('2026-12-07')).toEqual({ hrv: 58 });
    expect(variants.get('2026-12-06')).toEqual({ hrv: 55 });

    const rollingOnly = parseHrvSignal('2026-12-09:\n  HRV 7d Avg: 58 ms');
    expect(rollingOnly.size).toBe(0);
  });

  it('prefers the assessment average over the raw time-series samples for the same date', () => {
    // This is the real querySleepHrv shape: a title carrying two dates, an assessment
    // section, then a time-series section repeating every date.
    const report = [
      'Sleep HRV — 2026-12-04 to 2026-12-10',
      '========================',
      'Note: dates are wake-up days.',
      '',
      'HRV Assessment — Last 7 days',
      '========================',
      '',
      '2026-12-09:',
      '  HRV Avg: 62 ms — Low',
      '  Normal Range: 68 - 76 ms',
      '  Baseline: 72 ms',
      '2026-12-04:',
      '  HRV Avg: 66 ms — Below normal',
      '',
      'Sleep HRV Time Series — Last 7 days',
      '========================',
      '',
      '2026-12-09:',
      '  timestamp=1796306990, timezone=40, hrv=41 ms, status=4, confidence=100000',
      '  timestamp=1796308490, timezone=40, hrv=109 ms, status=4, confidence=83554',
      '2026-12-04:',
      '  timestamp=1796306990, timezone=40, hrv=57 ms, status=4, confidence=100000',
    ].join('\n');

    const map = parseHrvSignal(report);
    expect(map.get('2026-12-09')).toEqual({ hrv: 62 });
    expect(map.get('2026-12-04')).toEqual({ hrv: 66 });
  });

  it('keeps the resting-heart-rate format that already worked', () => {
    const map = parseRestingHrSignal('2026-12-09: 52 bpm\n2026-12-08: 51 bpm');
    expect(map.get('2026-12-09')).toEqual({ resting_hr: 52 });
    expect(map.get('2026-12-08')).toEqual({ resting_hr: 51 });
  });

  it('reads sleep duration and score across the provider label variants', () => {
    expect(parseSleepHours('Daily Sleep: 7h 32min (incl. naps)')).toBe(7.53);
    expect(parseSleepHours('Main Sleep (asleep): 6h 5min')).toBe(6.08);
    expect(parseSleepHours('Total Sleep Time: 452 min')).toBe(7.53);
    expect(parseSleepHours('Sleep Duration: 7.5 h')).toBe(7.5);
    expect(parseSleepHours('Sleep: 7:32')).toBe(7.53);
    expect(parseSleepHours('No sleep data')).toBeNull();

    const map = parseSleepSignal('2026-12-09:\nSleep Score: 84\nDaily Sleep: 7h 32min');
    expect(map.get('2026-12-09')).toEqual({ sleep_score: 84, sleep_duration_hours: 7.53 });
  });

  it('reads a JSON payload as readily as a text report', () => {
    const map = parseJsonSignal(
      JSON.stringify({ records: [{ date: '2026-12-09', hrvAvg: 62, restingHeartRate: 52, sleepTimeSeconds: 27120, sleepScore: 84 }] }),
    );
    expect(map?.get('2026-12-09')).toEqual({
      hrv: 62,
      resting_hr: 52,
      sleep_score: 84,
      sleep_duration_hours: 7.53,
    });
  });

  it('derives a bounded window from the athlete calendar date', () => {
    expect(recoveryWindow('2026-12-10', 30)).toEqual({ start: '2026-11-11', end: '2026-12-10', days: 30 });
    expect(recoveryWindow('2026-12-10', 1).days).toBe(7);
    expect(recoveryWindow('2026-12-10', 500).days).toBe(90);
    expect(recoveryWindow('2026-12-10', undefined as any).days).toBe(30);
  });
});

describe('COROS recovery pull', () => {
  it('reports a tool the account does not have as unavailable, and keeps the others', async () => {
    toolNames = ['querySleepHrv', 'queryRestingHeartRate'];
    toolImpl = (tool) => {
      if (tool === 'querySleepHrv') return textResult('2026-12-09:\n  HRV Avg: 62 ms');
      if (tool === 'queryRestingHeartRate') return textResult('2026-12-09: 52 bpm');
      throw new Error('Upstream timeout');
    };

    const pull = await pullCorosRecovery('token', { today: '2026-12-10', days: 14 });
    const status = Object.fromEntries(pull.signals.map((s) => [s.signal, s.status]));

    expect(status.hrv).toBe('ok');
    expect(status.resting_hr).toBe('ok');
    expect(status.sleep).toBe('unavailable');
    expect(status.recovery).toBe('failed');
    expect(pull.byDate.get('2026-12-09')).toMatchObject({ hrv: 62, resting_hr: 52 });
    // The missing sleep tool is never called at all.
    expect(calls.some((c) => c.tool === 'querySleepOverview')).toBe(false);
  });

  it('falls back to the date-range argument shape when the provider rejects `days`', async () => {
    toolNames = ['querySleepHrv', 'queryRestingHeartRate'];
    toolImpl = (tool, args) => {
      if (tool === 'querySleepHrv') {
        if (!args.startDate) throw new Error('Invalid arguments: startDate required');
        return textResult('2026-12-09:\n  HRV Avg: 64 ms');
      }
      if (tool === 'queryRestingHeartRate') return textResult('2026-12-09: 53 bpm');
      return textResult('');
    };

    const pull = await pullCorosRecovery('token', { today: '2026-12-10', days: 14 });
    const hrv = pull.signals.find((s) => s.signal === 'hrv');

    expect(hrv?.status).toBe('ok');
    expect(hrv?.tool).toBe('querySleepHrv');
    expect(pull.byDate.get('2026-12-09')?.hrv).toBe(64);
    const hrvCalls = calls.filter((c) => c.tool === 'querySleepHrv');
    expect(hrvCalls.length).toBe(2);
    expect(hrvCalls[1].args).toMatchObject({ startDate: '20261127', endDate: '20261210', days: 14 });
  });

  it('separates a transient failure from a tool the provider does not have', async () => {
    toolNames = ['querySleepHrv', 'queryRestingHeartRate'];
    toolImpl = () => { throw new Error('Unknown tool: querySleepHrv'); };

    const pull = await pullCorosRecovery('token', { today: '2026-12-10', days: 14 });
    const hrv = pull.signals.find((s) => s.signal === 'hrv');
    expect(hrv?.status).toBe('unavailable');
  });

  it('calls an answered-but-empty signal empty, not failed', async () => {
    toolNames = ['querySleepHrv', 'queryRestingHeartRate', 'querySleepData', 'queryStressLevel'];
    toolImpl = (tool) => {
      if (tool === 'queryRestingHeartRate') return textResult('2026-12-09: 52 bpm');
      if (tool === 'querySleepData') return textResult('No sleep records for this period.');
      return textResult('');
    };

    const pull = await pullCorosRecovery('token', { today: '2026-12-10', days: 14 });
    const sleep = pull.signals.find((s) => s.signal === 'sleep');
    expect(sleep?.status).toBe('empty');
    expect(pull.toolErrors).toEqual([]);
    expect(pull.byDate.get('2026-12-09')).toEqual({ date: '2026-12-09', resting_hr: 52 });
  });
});