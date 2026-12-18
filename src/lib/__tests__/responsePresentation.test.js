import { describe, expect, it } from 'vitest';
import {
  formatHorizon,
  formatInterval,
  formatPct,
  gateReasonLabel,
  presentResponse,
  statusCopy,
} from '../../lib/responsePresentation';

const record = {
  status: 'provisional',
  headline: 'A personal running response is fitted but has not earned authority.',
  summary: 'Fitted on 18 sessions.',
  models_json: JSON.stringify([
    {
      sport: 'running',
      label: 'Running',
      unit: 'm/s per bpm',
      status: 'provisional',
      confidence: 'low',
      sessions: 18,
      stream_share_pct: 44,
      span_days: 96,
      ctl_range: 21,
      fatigue_term: true,
      coefficients: {
        ctl_pct_per_10: 3.4,
        ctl_ci_pct_per_10: [-0.8, 7.7],
        tsb_pct_per_10: 1.1,
        tsb_ci_pct_per_10: [-2.0, 4.3],
      },
      fit: { r2: 0.31, residual_sd_log: 0.021 },
      validation: { improvement_pct: 6.2, baseline: 'time_trend', beats_baseline: false, folds: 17 },
      gate: { passed: false, reasons: ['no_out_of_sample_improvement', 'slope_interval_includes_zero'] },
      reference: { ctl: 48, tsb: -6 },
    },
  ]),
  forecast_json: JSON.stringify({
    available: true,
    authority: 'provisional',
    interval_level: 0.8,
    scenarios: [
      {
        label: 'If fitness holds and you are fully recovered',
        horizon_days: 7,
        change_pct: 1.2,
        interval_pct: [-2.4, 4.9],
      },
    ],
  }),
  anomalies_json: JSON.stringify({
    available: true,
    items: [{ kind: 'session', date: '2026-12-02', direction: 'above', change_pct: 4.1, text: 'Above the pattern.' }],
    note: 'A deviation is not a problem by itself.',
  }),
  simulation_json: JSON.stringify({
    available: true,
    days: 28,
    planned_sessions: 8,
    changes_applied: 1,
    current: { total_load: 700, peak_atl: 60, end_ctl: 52, min_tsb: -14 },
    proposed: { total_load: 650, peak_atl: 56, end_ctl: 50, min_tsb: -11 },
    delta: { total_load: -50, peak_atl: -4, end_ctl: -2, min_tsb: 3 },
    assumptions: ['Every planned session is completed as written.'],
  }),
  evidence_gaps: ['44% of running sessions carry a verified heart-rate stream.'],
  limitations: ['Terrain and heat are not controlled for.'],
};

describe('response presentation', () => {
  it('formats a percentage with a sign and an interval without inventing precision', () => {
    expect(formatPct(4.08)).toBe('+4.1%');
    expect(formatPct(-2.34)).toBe('-2.3%');
    expect(formatPct(0)).toBe('0%');
    expect(formatPct(null)).toBe('not available');
    expect(formatInterval([0.1, 7.9])).toBe('+0.1% to +7.9%');
    expect(formatInterval(null)).toBe('');
  });

  it('labels a horizon in days or weeks', () => {
    expect(formatHorizon(7)).toBe('7 days');
    expect(formatHorizon(28)).toBe('4 weeks');
  });

  it('turns a gate reason into what the athlete would need', () => {
    expect(gateReasonLabel('no_out_of_sample_improvement')).toBe('prediction better than a simple trend');
    expect(gateReasonLabel('sessions_below_minimum')).toBe('more comparable sessions');
  });

  it('keeps a provisional model provisional in the view', () => {
    const view = presentResponse(record);
    expect(view.status).toBe('provisional');
    expect(view.statusLabel).toBe('Provisional');
    expect(view.models[0].status).toBe('provisional');
    expect(view.models[0].slopePctPer10).toBe(3.4);
    expect(view.models[0].slopeInterval).toEqual([-0.8, 7.7]);
    expect(view.models[0].gateReasons).toContain('prediction better than a simple trend');
    expect(view.forecast.authority).toBe('provisional');
  });

  it('parses the stored JSON structures and keeps their values', () => {
    const view = presentResponse(record);
    expect(view.forecast.scenarios[0].intervalLabel).toBe('-2.4% to +4.9%');
    expect(view.anomalies.items[0].direction).toBe('above');
    expect(view.simulation.delta.total_load).toBe(-50);
    expect(view.gaps).toHaveLength(1);
    expect(view.limitations).toHaveLength(1);
  });

  it('falls back to a quiet empty view when no record exists', () => {
    const view = presentResponse(null);
    expect(view.status).toBe('missing');
    expect(view.models).toEqual([]);
    expect(view.forecast.available).toBe(false);
    expect(statusCopy('authoritative').tone).toBe('success');
  });

  it('does not break on a malformed stored string', () => {
    const view = presentResponse({ ...record, models_json: 'not json' });
    expect(view.models).toEqual([]);
    expect(view.status).toBe('provisional');
  });
});