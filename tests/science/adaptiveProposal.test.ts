import { describe, expect, it } from 'vitest';
import { isQualitySession, proposeAdaptation, stepDownZone } from '../../base44/shared/adaptiveProposal.ts';
import { validateAdjustments } from '../../base44/shared/planValidation.ts';

const TODAY = '2026-12-09';

const session = (over: any = {}) => ({
  id: over.id ?? 'p1',
  date: over.date ?? '2026-12-10',
  sport: over.sport ?? 'running',
  prescribed_duration_minutes: over.duration ?? 60,
  prescribed_intensity_zone: over.zone ?? 'easy',
  status: 'pending',
  ...over,
});

const adaptation = (over: any = {}) => ({
  constraints: { tier: over.tier ?? 'moderate' },
  classification: {
    state: over.state ?? 'uncertain',
    confidence: over.confidence ?? 'low',
    explanation: over.explanation ?? 'The recorded signals disagree.',
    basis: ['load.delta_pct'],
  },
  load: {
    delta_pct: over.loadDelta ?? 0,
    atl_ctl_ratio: over.ratio ?? 1,
    tsb: over.tsb ?? 0,
    progression_risk: over.risk ?? 'normal',
  },
  recovery: { pace: over.recoveryPace ?? 'keeping_pace', readiness_delta: over.readinessDelta ?? 0, available: true },
  adherence: {
    available: true,
    completion_pct: over.completion ?? 90,
    partial: over.partial ?? 0,
    skipped: over.skipped ?? 0,
    excess: over.excess ?? 0,
  },
  performance: {
    available: over.performanceAvailable ?? false,
    ef_delta_pct: over.efDelta ?? null,
    sport: 'running',
  },
});

const upcoming = [
  session({ id: 'easy-1', date: '2026-12-10', zone: 'easy', duration: 50 }),
  session({ id: 'quality-1', date: '2026-12-12', zone: 'threshold', duration: 60 }),
];

describe('zone vocabulary', () => {
  it('steps one level easier without inventing a zone', () => {
    expect(stepDownZone('interval')).toBe('threshold');
    expect(stepDownZone('threshold')).toBe('tempo');
    expect(stepDownZone('tempo')).toBe('easy');
    expect(stepDownZone('Z4')).toBe('Z3');
    expect(stepDownZone('Z1')).toBe('Z1');
    expect(stepDownZone('')).toBe('');
  });

  it('recognises quality sessions in both zone vocabularies', () => {
    expect(isQualitySession({ prescribed_intensity_zone: 'threshold' })).toBe(true);
    expect(isQualitySession({ prescribed_intensity_zone: 'Z4' })).toBe(true);
    expect(isQualitySession({ prescribed_intensity_zone: 'easy' })).toBe(false);
  });
});

describe('reduce', () => {
  it('scales back the next quality session when fatigue is elevated', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({ ratio: 1.42, recoveryPace: 'lagging', readinessDelta: -9, loadDelta: 30 }),
      upcoming,
      today: TODAY,
    });
    expect(result.decision).toBe('reduce');
    expect(result.warranted).toBe(true);
    expect(result.proposals).toHaveLength(1);
    const change = result.proposals[0];
    expect(change.id).toBe('quality-1');
    expect(change.original.duration_minutes).toBe(60);
    expect(change.proposed.duration_minutes).toBe(48);
    expect(change.proposed.intensity_zone).toBe('tempo');
    expect(change.reason).toContain('Readiness fell');
    expect(change.expected_benefit).toBeTruthy();
    expect(change.trade_offs.length).toBeGreaterThan(0);
    expect(change.confidence).toBe('moderate');
    expect(change.limitations.length).toBeGreaterThan(0);
  });

  it('produces a change the existing validator accepts', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({ tsb: -28 }),
      upcoming,
      today: TODAY,
    });
    const accepted = validateAdjustments(
      result.proposals.map((p: any) => ({
        id: p.id,
        new_duration_minutes: p.proposed.duration_minutes,
        new_intensity_zone: p.proposed.intensity_zone,
      })),
      upcoming,
    );
    expect(accepted.rejected).toHaveLength(0);
    expect(accepted.accepted).toHaveLength(1);
  });
});

describe('progress', () => {
  it('progresses the next easy session when performance is measured and completion holds', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({
        state: 'progressing',
        confidence: 'high',
        performanceAvailable: true,
        efDelta: 4.2,
        completion: 95,
        tier: 'moderate',
      }),
      upcoming,
      today: TODAY,
    });
    expect(result.decision).toBe('progress');
    expect(result.proposals[0].id).toBe('easy-1');
    expect(result.proposals[0].proposed.duration_minutes).toBe(55);
    expect(result.proposals[0].reason).toContain('improved 4.2%');
  });

  it('keeps the step smaller for a conservative athlete', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({
        state: 'progressing',
        confidence: 'high',
        performanceAvailable: true,
        efDelta: 3,
        completion: 95,
        tier: 'conservative',
      }),
      upcoming,
      today: TODAY,
    });
    expect(result.proposals[0].proposed.duration_minutes).toBe(53);
  });

  it('refuses to add load when planned sessions are not being completed', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({
        state: 'progressing',
        confidence: 'high',
        performanceAvailable: true,
        efDelta: 3,
        completion: 45,
      }),
      upcoming,
      today: TODAY,
    });
    expect(result.warranted).toBe(false);
    expect(result.decision).toBe('preserve');
    expect(result.no_change_reason).toBe('adherence_below_threshold');
  });
});

describe('preserve and insufficient evidence', () => {
  it('states plainly that maintenance needs no change', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({ state: 'maintaining', confidence: 'moderate' }),
      upcoming,
      today: TODAY,
    });
    expect(result.decision).toBe('preserve');
    expect(result.warranted).toBe(false);
    expect(result.proposals).toEqual([]);
    expect(result.no_change_reason).toBe('maintaining');
    expect(result.headline).toBe('No change is warranted');
  });

  it('does not invent a change from an uncertain assessment', () => {
    const result = proposeAdaptation({ adaptation: adaptation(), upcoming, today: TODAY });
    expect(result.warranted).toBe(false);
    expect(result.no_change_reason).toBe('insufficient_evidence');
    expect(result.evidence.some((item: any) => item.provenance === 'inference')).toBe(true);
  });

  it('reports insufficient evidence when no assessment exists', () => {
    const result = proposeAdaptation({ adaptation: null, upcoming, today: TODAY });
    expect(result.decision).toBe('insufficient_evidence');
    expect(result.no_change_reason).toBe('adaptation_unavailable');
  });

  it('defers to an active coaching hold', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({ ratio: 1.5 }),
      upcoming,
      today: TODAY,
      holdActive: true,
    });
    expect(result.decision).toBe('defer');
    expect(result.warranted).toBe(false);
    expect(result.no_change_reason).toBe('coaching_hold_active');
  });
});

describe('matching the prescription to actual training', () => {
  it('brings the plan down when planned sessions are repeatedly missed', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({ state: 'maintaining', confidence: 'moderate', partial: 2, skipped: 1 }),
      upcoming,
      today: TODAY,
    });
    expect(result.decision).toBe('reduce');
    expect(result.warranted).toBe(true);
    expect(result.proposals[0].change_kind).toBe('match_actual');
    expect(result.proposals[0].reason).toContain('partial or skipped');
    expect(result.confidence).toBe('low');
  });

  it('brings the plan up when the athlete repeatedly exceeds it', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({ state: 'uncertain', excess: 3 }),
      upcoming,
      today: TODAY,
    });
    expect(result.decision).toBe('progress');
    expect(result.proposals[0].change_kind).toBe('match_actual');
    expect(result.proposals[0].id).toBe('easy-1');
    expect(result.proposals[0].reason).toContain('above the prescription');
  });

  it('does not raise the plan while recovery is lagging', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({ state: 'uncertain', excess: 3, recoveryPace: 'lagging', readinessDelta: -8 }),
      upcoming,
      today: TODAY,
    });
    expect(result.decision).not.toBe('progress');
  });
});

describe('upcoming session selection', () => {
  it('never proposes a change to a past or completed session', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({ ratio: 1.4 }),
      upcoming: [
        session({ id: 'past', date: '2026-12-01', zone: 'threshold' }),
        session({ id: 'done', date: '2026-12-11', zone: 'threshold', status: 'completed' }),
        session({ id: 'next', date: '2026-12-12', zone: 'threshold' }),
      ],
      today: TODAY,
    });
    expect(result.proposals[0].id).toBe('next');
  });

  it('reports nothing to adjust when no pending sessions remain', () => {
    const result = proposeAdaptation({
      adaptation: adaptation({ ratio: 1.4 }),
      upcoming: [session({ id: 'past', date: '2026-12-01' })],
      today: TODAY,
    });
    expect(result.decision).toBe('insufficient_evidence');
    expect(result.no_change_reason).toBe('no_upcoming_sessions');
  });
});