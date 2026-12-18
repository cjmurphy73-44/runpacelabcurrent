// base44/shared/adaptiveProposal.ts
// Turns the deterministic adaptation block into a specific, bounded proposal for
// the athlete's next planned session. Pure: no SDK calls, no model.
//
// Two rules govern everything here:
//   1. No proposal without evidence. When the adaptation block is uncertain for a
//      data reason, the answer is "no change", stated plainly.
//   2. The athlete approves. This module only describes what could change and why;
//      the existing signed-proposal approval path performs any write.

import { validateAdjustments } from './planValidation.ts';
import { simulatePlan } from './individualResponse.ts';
import { addDays } from './weeklySynthesis.ts';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (v: number) => Math.round(v);

const QUALITY_ZONES = new Set(['tempo', 'threshold', 'interval', 'race', 'z3', 'z4', 'z5']);
const EASY_ZONES = new Set(['easy', 'long', 'recovery', 'z1', 'z2', '']);

export function isQualitySession(session: any): boolean {
  const zone = String(session?.prescribed_intensity_zone ?? '').trim().toLowerCase();
  return QUALITY_ZONES.has(zone);
}

/** One step easier, preserving the zone vocabulary the plan already uses. */
export function stepDownZone(zone: unknown): string {
  if (typeof zone !== 'string' || !zone.trim()) return '';
  const value = zone.trim();
  const zMatch = /^Z([1-5])$/i.exec(value);
  if (zMatch) {
    const level = Number(zMatch[1]);
    return level <= 1 ? 'Z1' : `Z${level - 1}`;
  }
  const lower = value.toLowerCase();
  if (lower === 'interval') return 'threshold';
  if (lower === 'threshold') return 'tempo';
  if (lower === 'tempo') return 'easy';
  if (lower === 'race') return 'threshold';
  if (lower === 'long') return 'easy';
  if (lower === 'easy') return 'recovery';
  if (lower === 'recovery') return 'recovery';
  return lower;
}

const TIER_STEP: Record<string, number> = { conservative: 0.05, moderate: 0.1, aggressive: 0.15 };

export interface ProposalInput {
  adaptation: any;
  upcoming?: any[];
  today: string;
  tier?: string | null;
  holdActive?: boolean;
  /** Start state and time constants, so every proposal can be simulated. */
  startCtl?: number | null;
  startAtl?: number | null;
  tauFitness?: number | null;
  tauFatigue?: number | null;
  /** Sport whose measured response exists, used to target a progression. */
  primarySport?: string | null;
}

/**
 * The plan as written against the plan with this one change, on the same horizon.
 * A proposal without this comparison is an opinion; with it, the athlete can see
 * what the change is expected to cost and buy.
 */
function simulateConsequences(target: any, accepted: any, input: ProposalInput, upcoming: any[]) {
  const planRows = upcoming.map((session) => ({ ...session, status: 'pending' }));
  const simulation = simulatePlan({
    today: input.today,
    planSessions: planRows,
    proposal: {
      proposals: [
        {
          original: { date: target.date, sport: target.sport ?? null },
          proposed: {
            duration_minutes: accepted.prescribed_duration_minutes,
            intensity_zone: accepted.prescribed_intensity_zone,
          },
        },
      ],
    },
    startCtl: input.startCtl ?? null,
    startAtl: input.startAtl ?? null,
    tauFitness: input.tauFitness ?? null,
    tauFatigue: input.tauFatigue ?? null,
  });

  if (!simulation.available) {
    return {
      available: false,
      reason: simulation.reason,
      note: 'No dated planned sessions are available to compare, so the consequence is not simulated.',
    };
  }

  return {
    available: true,
    horizon_days: simulation.days,
    load_delta: simulation.delta.total_load,
    peak_fatigue_delta: simulation.delta.peak_atl,
    end_fitness_delta: simulation.delta.end_ctl,
    lowest_form_delta: simulation.delta.min_tsb,
    compared_against: 'the plan as written, over the same horizon',
    note: 'Planned load is a relative planning unit, not a measured TRIMP. The simulation steps modelled load only.',
  };
}

/**
 * Builds the adaptation proposal. `decision` is the headline judgement; `proposals`
 * holds at most one concrete session change, because a plan should move one step at
 * a time and every extra change is another thing the athlete has to check.
 */
export function proposeAdaptation(input: ProposalInput) {
  const { adaptation, today } = input;
  const tier = input.tier || adaptation?.constraints?.tier || 'conservative';
  const upcoming = (Array.isArray(input.upcoming) ? input.upcoming : [])
    .filter(
      (session) =>
        session &&
        typeof session.id === 'string' &&
        typeof session.date === 'string' &&
        session.date >= today &&
        (session.status === undefined || session.status === 'pending'),
    )
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const context = { input, upcoming };

  const base = {
    decision: 'preserve' as string,
    warranted: false,
    headline: 'No change is warranted',
    summary: '',
    confidence: 'low' as string,
    proposals: [] as any[],
    evidence: [] as { label: string; value: string; provenance: string }[],
    trade_offs: [] as string[],
    limitations: [] as string[],
    alternatives_considered: [
      'Volume progression and recovery modification are held back unless load, recovery and adherence all support them.',
      'A distribution change is only proposed when two quality sessions sit on consecutive days.',
      'Sport-specific targeting prefers the sport whose response is actually measured.',
    ] as string[],
    expected_consequences: null as any,
    no_change_reason: null as string | null,
    approval_required: true,
  };

  if (!adaptation?.classification) {
    return {
      ...base,
      decision: 'insufficient_evidence',
      headline: 'No adaptation evidence yet',
      summary: 'Build your training outlook first; no plan change can be justified without it.',
      no_change_reason: 'adaptation_unavailable',
    };
  }

  if (input.holdActive) {
    return {
      ...base,
      decision: 'defer',
      headline: 'Plan changes wait until the coaching hold clears',
      summary: 'A current restriction takes priority over any load adjustment.',
      no_change_reason: 'coaching_hold_active',
      limitations: ['A restriction in a coaching message overrides modelled load and recovery signals.'],
    };
  }

  if (!upcoming.length) {
    return {
      ...base,
      decision: 'insufficient_evidence',
      headline: 'No upcoming sessions to adjust',
      summary: 'There are no pending planned sessions in the next block, so nothing is proposed.',
      no_change_reason: 'no_upcoming_sessions',
    };
  }

  const classification = adaptation.classification;
  const load = adaptation.load ?? {};
  const recovery = adaptation.recovery ?? {};
  const adherence = adaptation.adherence ?? {};
  const performance = adaptation.performance ?? {};

  const evidence: { label: string; value: string; provenance: string }[] = [];
  const push = (label: string, value: unknown, provenance: string) => {
    if (value === null || value === undefined || value === '') return;
    evidence.push({ label, value: String(value), provenance });
  };
  push('Adaptation state', `${classification.state} (${classification.confidence} confidence)`, 'inference');
  push('Speed/power per heartbeat', finite(performance.ef_delta_pct) ? `${performance.ef_delta_pct > 0 ? '+' : ''}${performance.ef_delta_pct}%` : null, 'measured');
  push('Weekly load change', finite(load.delta_pct) ? `${load.delta_pct > 0 ? '+' : ''}${load.delta_pct}% vs prior 4 weeks` : null, 'calculated');
  push('Acute:chronic ratio', finite(load.atl_ctl_ratio) ? load.atl_ctl_ratio : null, 'calculated');
  push('Form (TSB)', finite(load.tsb) ? load.tsb : null, 'calculated');
  push('Readiness change', finite(recovery.readiness_delta) ? `${recovery.readiness_delta > 0 ? '+' : ''}${recovery.readiness_delta} points` : null, 'calculated');
  push('Plan completion', finite(adherence.completion_pct) ? `${adherence.completion_pct}%` : null, 'calculated');
  push('Progression risk', load.progression_risk && load.progression_risk !== 'normal' ? load.progression_risk : null, 'calculated');

  const limitations = [
    'Modelled load and form are estimates from recorded sessions, not measurements of fitness.',
    'A proposal is a single step, not a forecast of outcome.',
    'Recorded training does not capture sleep, illness, terrain, weather or stress outside the app.',
  ];
  if (!performance.available) {
    limitations.unshift('No comparable stream-recorded sessions, so this proposal does not rest on a measured performance change.');
  }

  // ---- reduce ------------------------------------------------------------
  const fatigued =
    (finite(load.atl_ctl_ratio) && load.atl_ctl_ratio >= 1.3) ||
    (finite(load.tsb) && load.tsb <= -20) ||
    recovery.pace === 'lagging' ||
    load.progression_risk === 'high';

  if (fatigued) {
    const target = upcoming.find(isQualitySession) ?? upcoming[0];
    const prescribed = finite(target.prescribed_duration_minutes) ? target.prescribed_duration_minutes : 0;
    if (prescribed > 0) {
      const nextDuration = Math.max(15, round(prescribed * 0.8));
      const nextZone = isQualitySession(target) ? stepDownZone(target.prescribed_intensity_zone) : target.prescribed_intensity_zone || '';
      const changes = [
        { id: target.id, new_duration_minutes: nextDuration, new_intensity_zone: nextZone, rationale: '' },
      ];
      const validated = validateAdjustments(changes, upcoming, {
        maxSessionMinutes: Math.max(90, Math.min(240, prescribed * 1.5)),
        maxIncreasePct: 20,
      });
      if (validated.accepted.length) {
        const accepted = validated.accepted[0];
        return {
          ...base,
          decision: 'reduce',
          warranted: true,
          headline: isQualitySession(target) ? 'Back off the next quality session' : 'Reduce the next session',
          summary:
            recovery.pace === 'lagging'
              ? 'Accumulated load is outrunning recovery, so the next session is scaled back rather than pushed.'
              : 'Fatigue is elevated relative to fitness, so the next session is scaled back.',
          confidence: recovery.pace === 'lagging' && (finite(load.atl_ctl_ratio) && load.atl_ctl_ratio >= 1.3) ? 'moderate' : 'low',
          evidence,
          trade_offs: [
            'Short-term training stimulus is lower.',
            'A deliberate reduction costs little fitness and protects the following weeks.',
          ],
          limitations,
          proposals: [
            proposalFor(target, accepted, {
              changeKind: 'reduce',
              reason:
                recovery.pace === 'lagging'
                  ? `Readiness fell ${Math.abs(recovery.readiness_delta ?? 0)} points while weekly load rose ${load.delta_pct}%.`
                  : `Acute load is ${load.atl_ctl_ratio ?? 'elevated'} times chronic load with form at ${load.tsb ?? 'a low value'}.`,
              expectedBenefit: 'Restores the balance between load and recovery before the next quality effort.',
              tradeOffs: ['Less stimulus this session.', 'The following key session is more likely to be completed as prescribed.'],
              confidence: recovery.pace === 'lagging' ? 'moderate' : 'low',
              limitations,
            }, context),
          ],
        };
      }
    }
  }

  // ---- progress ----------------------------------------------------------
  const progressing = classification.state === 'progressing' && classification.confidence !== 'low';
  const adherenceOk = !adherence.available || (finite(adherence.completion_pct) && adherence.completion_pct >= 80);
  if (progressing && adherenceOk && recovery.pace !== 'lagging' && load.progression_risk === 'normal') {
    // Target the sport whose response is actually measured, so a progression is
    // placed where the evidence can judge it.
    const easySessions = upcoming.filter((session) =>
      EASY_ZONES.has(String(session.prescribed_intensity_zone ?? '').trim().toLowerCase()),
    );
    const target =
      (input.primarySport ? easySessions.find((session) => session.sport === input.primarySport) : null) ??
      easySessions[0] ??
      null;
    const prescribed = target && finite(target.prescribed_duration_minutes) ? target.prescribed_duration_minutes : 0;
    if (target && prescribed > 0) {
      const step = TIER_STEP[tier] ?? TIER_STEP.conservative;
      const nextDuration = round(prescribed * (1 + step));
      const changes = [
        {
          id: target.id,
          new_duration_minutes: nextDuration,
          new_intensity_zone: target.prescribed_intensity_zone || '',
          rationale: '',
        },
      ];
      const validated = validateAdjustments(changes, upcoming, {
        maxSessionMinutes: Math.max(90, Math.min(240, prescribed * 1.5)),
        maxIncreasePct: 20,
      });
      if (validated.accepted.length) {
        const accepted = validated.accepted[0];
        return {
          ...base,
          decision: 'progress',
          warranted: true,
          headline: 'Progress the next easy session',
          summary: `Performance is measurably responding and completion is holding at ${adherence.completion_pct ?? 'a high level'}%, so a small progression is supported.`,
          confidence: classification.confidence,
          evidence,
          trade_offs: [
            `A ${Math.round(step * 100)}% duration step is small enough to absorb, but it is still added load.`,
            'If recovery stalls next week, the step is reversed before it compounds.',
          ],
          limitations,
          proposals: [
            proposalFor(target, accepted, {
              changeKind: 'progress',
              reason: `Speed or power per heartbeat improved ${performance.ef_delta_pct}% across matched recorded sessions.`,
              expectedBenefit: 'Extends the current adaptation while load is still being absorbed.',
              tradeOffs: [`${Math.round(step * 100)}% more duration on this session.`, 'Slightly higher recovery demand this week.'],
              confidence: classification.confidence,
              limitations,
            }, context),
          ],
        };
      }
    }
  }

  // ---- rebuild after a detraining block ----------------------------------
  if (classification.state === 'detraining') {
    const target = upcoming[0];
    const prescribed = finite(target.prescribed_duration_minutes) ? target.prescribed_duration_minutes : 0;
    if (prescribed > 0) {
      const changes = [
        {
          id: target.id,
          new_duration_minutes: Math.max(15, round(prescribed * 0.85)),
          new_intensity_zone: stepDownZone(target.prescribed_intensity_zone),
          rationale: '',
        },
      ];
      const validated = validateAdjustments(changes, upcoming, {
        maxSessionMinutes: Math.max(90, Math.min(240, prescribed * 1.5)),
        maxIncreasePct: 20,
      });
      if (validated.accepted.length) {
        return {
          ...base,
          decision: 'rebuild',
          warranted: true,
          headline: 'Reintroduce load gradually',
          summary: 'Recorded performance and load both fell, so the plan resumes below its previous level instead of at it.',
          confidence: 'low',
          evidence,
          trade_offs: ['Progress is slower than the original plan assumed.', 'A gradual return lowers the chance of a second interruption.'],
          limitations,
          proposals: [
            proposalFor(target, validated.accepted[0], {
              changeKind: 'rebuild',
              reason: classification.explanation,
              expectedBenefit: 'Rebuilds tolerance before returning to prescribed volume.',
              tradeOffs: ['Lower stimulus than prescribed.', 'Requires a further review before full progression.'],
              confidence: 'low',
              limitations,
            }, context),
          ],
        };
      }
    }
  }

  // ---- correct a distribution flaw --------------------------------------
  // Two quality sessions on consecutive days is the one distribution error a
  // single-session change can correct, so it is the only one proposed here.
  const qualityDates = upcoming.filter(isQualitySession).map((session) => session.date);
  const stackedDate = qualityDates.find(
    (date, index) => index > 0 && date === addDays(qualityDates[index - 1], 1),
  );
  if (stackedDate && recovery.pace !== 'lagging' && load.progression_risk !== 'high') {
    const second = upcoming.find((session) => isQualitySession(session) && session.date === stackedDate);
    const prescribed = second && finite(second.prescribed_duration_minutes) ? second.prescribed_duration_minutes : 0;
    if (second && prescribed > 0) {
      const changes = [
        {
          id: second.id,
          new_duration_minutes: prescribed,
          new_intensity_zone: stepDownZone(second.prescribed_intensity_zone),
          rationale: '',
        },
      ];
      const validated = validateAdjustments(changes, upcoming, {
        maxSessionMinutes: Math.max(90, Math.min(240, prescribed * 1.5)),
        maxIncreasePct: 20,
      });
      if (validated.accepted.length) {
        return {
          ...base,
          decision: 'redistribute',
          warranted: true,
          headline: 'Separate two quality sessions that sit back to back',
          summary: `Quality sessions fall on consecutive days (${stackedDate}), so the second is stepped down to keep the hard work separated.`,
          confidence: 'low',
          evidence,
          trade_offs: [
            'The second quality session carries less stimulus.',
            'Separating the two efforts keeps the first productive instead of turning both into fatigue.',
          ],
          limitations,
          proposals: [
            proposalFor(
              second,
              validated.accepted[0],
              {
                changeKind: 'redistribute',
                reason: `Two quality sessions are scheduled on consecutive days, ending ${stackedDate}.`,
                expectedBenefit: 'Preserves the quality of the first session and keeps the week readable.',
                tradeOffs: ['One less hard session this week.', 'The distribution changes, not the total volume.'],
                confidence: 'low',
                limitations,
              },
              context,
            ),
          ],
        };
      }
    }
  }

  // ---- match the prescription to what is actually happening --------------
  const underDone = (adherence.partial ?? 0) + (adherence.skipped ?? 0);
  const overDone = adherence.excess ?? 0;
  if (adherence.available && underDone >= 2) {
    const target = upcoming[0];
    const prescribed = finite(target.prescribed_duration_minutes) ? target.prescribed_duration_minutes : 0;
    if (prescribed > 0) {
      const changes = [
        {
          id: target.id,
          new_duration_minutes: Math.max(15, round(prescribed * 0.85)),
          new_intensity_zone: target.prescribed_intensity_zone || '',
          rationale: '',
        },
      ];
      const validated = validateAdjustments(changes, upcoming, {
        maxSessionMinutes: Math.max(90, Math.min(240, prescribed * 1.5)),
        maxIncreasePct: 20,
      });
      if (validated.accepted.length) {
        return {
          ...base,
          decision: 'reduce',
          warranted: true,
          headline: 'Match the plan to what you are completing',
          summary: `${underDone} settled planned sessions were partial or skipped, so the next prescription is brought closer to what you actually complete.`,
          confidence: 'low',
          evidence,
          trade_offs: [
            'The plan becomes less ambitious.',
            'A smaller prescription does not address why sessions were missed in the first place.',
          ],
          limitations,
          proposals: [
            proposalFor(target, validated.accepted[0], {
              changeKind: 'match_actual',
              reason: `${underDone} settled planned sessions were partial or skipped over the window.`,
              expectedBenefit: 'A prescription you complete consistently builds more fitness than one repeatedly missed.',
              tradeOffs: ['Lower prescribed load.', 'The reason sessions were missed is not resolved by this change.'],
              confidence: 'low',
              limitations,
            }, context),
          ],
        };
      }
    }
  }

  if (adherence.available && overDone >= 2 && recovery.pace !== 'lagging' && load.progression_risk === 'normal') {
    const target = upcoming.find((session) =>
      EASY_ZONES.has(String(session.prescribed_intensity_zone ?? '').trim().toLowerCase()),
    );
    const prescribed = target && finite(target.prescribed_duration_minutes) ? target.prescribed_duration_minutes : 0;
    if (target && prescribed > 0) {
      const step = TIER_STEP[tier] ?? TIER_STEP.conservative;
      const changes = [
        {
          id: target.id,
          new_duration_minutes: round(prescribed * (1 + step)),
          new_intensity_zone: target.prescribed_intensity_zone || '',
          rationale: '',
        },
      ];
      const validated = validateAdjustments(changes, upcoming, {
        maxSessionMinutes: Math.max(90, Math.min(240, prescribed * 1.5)),
        maxIncreasePct: 20,
      });
      if (validated.accepted.length) {
        return {
          ...base,
          decision: 'progress',
          warranted: true,
          headline: 'Match the plan to the work you are already doing',
          summary: `${overDone} settled planned sessions were exceeded, so the prescription is brought closer to the training you are already absorbing.`,
          confidence: 'low',
          evidence,
          trade_offs: ['More load on this session.', 'Exceeding a prescription is not the same as a measured performance gain.'],
          limitations,
          proposals: [
            proposalFor(target, validated.accepted[0], {
              changeKind: 'match_actual',
              reason: `${overDone} settled planned sessions were completed above the prescription.`,
              expectedBenefit: 'Aligns the plan with the training already being absorbed.',
              tradeOffs: [`${Math.round(step * 100)}% more duration on this session.`, 'No measured performance signal supports the step on its own.'],
              confidence: 'low',
              limitations,
            }, context),
          ],
        };
      }
    }
  }

  // ---- preserve ----------------------------------------------------------
  const preserved =
    classification.state === 'maintaining' ||
    (classification.state === 'progressing' && !adherenceOk) ||
    (classification.state === 'uncertain' && !fatigued);
  return {
    ...base,
    decision: preserved ? 'preserve' : 'insufficient_evidence',
    headline: 'No change is warranted',
    summary:
      classification.state === 'maintaining'
        ? 'Training is being absorbed at the current level and no measured signal argues for a change.'
        : classification.state === 'progressing'
          ? 'Performance is improving, but planned sessions are not being completed often enough to add load.'
          : 'The recorded evidence does not support a specific change to your plan.',
    confidence: classification.confidence,
    evidence,
    trade_offs: [],
    limitations,
    no_change_reason:
      classification.state === 'maintaining'
        ? 'maintaining'
        : classification.state === 'progressing'
          ? 'adherence_below_threshold'
          : 'insufficient_evidence',
  };
}

function proposalFor(
  target: any,
  accepted: any,
  meta: any,
  context?: { input: ProposalInput; upcoming: any[] },
) {
  return {
    id: target.id,
    date: target.date,
    sport: target.sport ?? null,
    change_kind: meta.changeKind,
    original: {
      date: target.date,
      sport: target.sport ?? null,
      duration_minutes: finite(target.prescribed_duration_minutes) ? target.prescribed_duration_minutes : null,
      intensity_zone: target.prescribed_intensity_zone || '',
      title: typeof target.title === 'string' ? target.title : null,
    },
    proposed: {
      duration_minutes: accepted.prescribed_duration_minutes,
      intensity_zone: accepted.prescribed_intensity_zone ?? (target.prescribed_intensity_zone || ''),
    },
    reason: meta.reason,
    expected_benefit: meta.expectedBenefit,
    trade_offs: meta.tradeOffs,
    confidence: meta.confidence,
    limitations: meta.limitations,
    expected_consequences: context
      ? simulateConsequences(target, accepted, context.input, context.upcoming)
      : null,
  };
}