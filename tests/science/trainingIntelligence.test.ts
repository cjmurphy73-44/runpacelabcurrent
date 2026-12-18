import { describe, it, expect } from 'vitest';
import { buildTrainingIntelligence, STATE_LABELS } from '../../base44/shared/trainingIntelligence.ts';

const AS_OF = '2026-12-09';

const authoritativeResponse = {
  status: 'authoritative',
  models: [
    {
      label: 'Running',
      fit: { r2: 0.4 },
      coefficients: { ctl_pct_per_10: 1.4, ctl_ci_pct_per_10: [0.4, 2.4] },
    },
  ],
  anomalies: { items: [] },
};

const steadyAdaptation = {
  classification: { state: 'progressing', confidence: 'moderate', explanation: 'Load rose and performance followed.' },
  load: { tsb: -4, atl_ctl_ratio: 1.05, delta_pct: 6 },
  recovery: { available: true, pace: 'keeping pace', readiness_delta: 1 },
  adherence: { available: true, completion_pct: 88 },
  performance: { available: true, ef_delta_pct: 2.1, sessions_recent: 9 },
};

describe('Training intelligence: combined state', () => {
  it('reads adaptation when performance responds and recovery keeps pace', () => {
    const intelligence = buildTrainingIntelligence({
      asOf: AS_OF,
      response: authoritativeResponse,
      adaptation: steadyAdaptation,
      weekly: [{ week_start: '2026-12-01', status: 'complete', headline: 'Six sessions, load up 8%.' }],
    });
    expect(intelligence.state).toBe('adapting');
    expect(intelligence.label).toBe(STATE_LABELS.adapting);
    expect(intelligence.confidence).toBe('high');
    expect(intelligence.why).toMatch(/recovery is keeping pace/i);
  });

  it('never calls an athlete adapting while load is outrunning recovery', () => {
    const intelligence = buildTrainingIntelligence({
      asOf: AS_OF,
      response: authoritativeResponse,
      adaptation: {
        ...steadyAdaptation,
        classification: { state: 'progressing', confidence: 'moderate', explanation: '' },
        load: { tsb: -28, atl_ctl_ratio: 1.42, delta_pct: 30 },
        recovery: { available: true, pace: 'lagging', readiness_delta: -6 },
      },
    });
    expect(intelligence.state).toBe('accumulating_fatigue');
    expect(intelligence.why).toMatch(/outrunning recovery/i);
  });

  it('keeps maintaining as a legitimate outcome', () => {
    const intelligence = buildTrainingIntelligence({
      asOf: AS_OF,
      response: { status: 'insufficient', models: [], anomalies: { items: [] } },
      adaptation: {
        ...steadyAdaptation,
        classification: { state: 'maintaining', confidence: 'moderate', explanation: '' },
        load: { tsb: 2, atl_ctl_ratio: 1, delta_pct: 0 },
      },
    });
    expect(intelligence.state).toBe('maintaining');
    expect(intelligence.why).toMatch(/legitimate outcome/i);
  });

  it('stays uncertain when the evidence does not separate adaptation from noise', () => {
    const intelligence = buildTrainingIntelligence({
      asOf: AS_OF,
      response: { status: 'insufficient', models: [], anomalies: { items: [] } },
      adaptation: null,
      weekly: [],
    });
    expect(intelligence.state).toBe('uncertain');
    expect(intelligence.evidence_gaps.length).toBeGreaterThan(0);
  });
});

describe('Training intelligence: no competing narrative', () => {
  it('references the stored weekly synthesis instead of rewriting it', () => {
    const intelligence = buildTrainingIntelligence({
      asOf: AS_OF,
      response: authoritativeResponse,
      adaptation: steadyAdaptation,
      weekly: [
        { week_start: '2026-12-01', status: 'complete', headline: 'Six sessions, load up 8%.', load_trend: 'Load +8% against your four-week average.' },
        { week_start: '2026-11-24', status: 'complete', headline: 'Five sessions, steady.' },
      ],
    });
    const weeklyItems = intelligence.what_changed.filter((item) => item.basis.startsWith('weekly.'));
    expect(weeklyItems.length).toBeGreaterThan(0);
    expect(weeklyItems[0].text).toBe('Six sessions, load up 8%.');
    expect(intelligence.weeks_connected).toBe(2);
    expect(intelligence.narrative_source).toBe('deterministic');
    expect(intelligence.note).toMatch(/referenced here, not regenerated/i);
  });

  it('labels the provenance of each statement', () => {
    const intelligence = buildTrainingIntelligence({
      asOf: AS_OF,
      response: authoritativeResponse,
      adaptation: steadyAdaptation,
      weekly: [],
    });
    const measured = intelligence.what_changed.find((item) => item.provenance === 'measured');
    expect(measured).toBeTruthy();
    expect(measured.text).toMatch(/efficiency changed/i);
  });
});