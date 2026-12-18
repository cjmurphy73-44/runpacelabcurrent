// base44/shared/trainingIntelligence.ts
// One coherent picture of whether the athlete is adapting, maintaining, accumulating
// fatigue or giving an uncertain response.
//
// This module does not compute a second version of anything. It reads the values the
// other deterministic blocks already produced (the response model, the twelve-week
// adaptation assessment, the stored weekly syntheses, the modelled form) and states
// what they mean together. Stored weekly narratives are referenced, never rewritten,
// so the athlete never sees two competing explanations of the same week.
//
// Pure: no SDK, no model, no I/O.

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const round = (v: number, places = 0) => Math.round(v * 10 ** places) / 10 ** places;

export const INTELLIGENCE_STATES = ['adapting', 'maintaining', 'accumulating_fatigue', 'uncertain'] as const;
export type IntelligenceState = (typeof INTELLIGENCE_STATES)[number];

export const STATE_LABELS: Record<IntelligenceState, string> = {
  adapting: 'Adapting',
  maintaining: 'Maintaining',
  accumulating_fatigue: 'Accumulating fatigue',
  uncertain: 'Uncertain response',
};

export const STATE_DESCRIPTIONS: Record<IntelligenceState, string> = {
  adapting: 'Recorded performance and load are moving together, and recovery is keeping pace.',
  maintaining: 'Training is being absorbed at the current level without a measured gain or loss.',
  accumulating_fatigue: 'Load is rising faster than recovery, so the response cannot be read as adaptation.',
  uncertain: 'The recorded evidence does not separate adaptation from noise.',
};

export interface IntelligenceInput {
  asOf: string;
  response?: any;
  adaptation?: any;
  weekly?: any[];
  currentForm?: any;
}

function weeklyFacts(weekly: any[]) {
  const rows = (Array.isArray(weekly) ? weekly : [])
    .filter((row) => typeof row?.week_start === 'string')
    .sort((a, b) => (a.week_start < b.week_start ? 1 : -1))
    .slice(0, 4);
  const latest = rows[0] ?? null;
  const prior = rows[1] ?? null;
  return { rows, latest, prior };
}

function loadDirection(adaptation: any): string | null {
  const delta = adaptation?.load?.delta_pct;
  if (!finite(delta)) return null;
  if (delta >= 10) return 'rising';
  if (delta <= -10) return 'falling';
  return 'steady';
}

/**
 * The combined state. Ordered rules, most consequential first, so a fatigued
 * athlete is never described as adapting because one signal happens to be positive.
 */
export function buildTrainingIntelligence(input: IntelligenceInput) {
  const response = input.response ?? null;
  const adaptation = input.adaptation ?? null;
  const form = input.currentForm ?? null;
  const { rows, latest, prior } = weeklyFacts(input.weekly ?? []);

  // Accept either the computed block (classification nested) or the stored record
  // (state flattened), so the combined reading never depends on which shape it was
  // handed.
  const classification =
    adaptation?.classification ??
    (adaptation?.state
      ? { state: adaptation.state, confidence: adaptation.confidence, explanation: adaptation.explanation }
      : null);
  const load = adaptation?.load ?? adaptation?.load_state ?? {};
  const recovery = adaptation?.recovery ?? {};
  const adherence = adaptation?.adherence ?? {};
  const performance = adaptation?.performance ?? {};

  const primary = response?.models?.[0] ?? null;
  const interval = Array.isArray(primary?.coefficients?.ctl_ci_pct_per_10)
    ? primary.coefficients.ctl_ci_pct_per_10
    : null;
  const responsePositive = Boolean(interval && interval[0] > 0);
  const responseNegative = Boolean(interval && interval[1] < 0);
  const provisional = response?.status === 'provisional';

  const tsb = finite(load.tsb) ? load.tsb : finite(form?.tsb) ? form.tsb : null;
  const atlCtl = finite(load.atl_ctl_ratio) ? load.atl_ctl_ratio : null;
  const readinessDelta = finite(recovery.readiness_delta) ? recovery.readiness_delta : null;

  const fatigued =
    ((finite(tsb) && (tsb as number) <= -20) || (atlCtl !== null && atlCtl >= 1.3)) &&
    (recovery.pace === 'lagging' || (readinessDelta !== null && readinessDelta <= -3));

  const progressing = classification?.state === 'progressing' || (responsePositive && !provisional) || responsePositive;
  const detraining = classification?.state === 'detraining';
  const maintaining = classification?.state === 'maintaining';
  const adherenceOk = !adherence.available || (finite(adherence.completion_pct) && adherence.completion_pct >= 60);

  let state: IntelligenceState = 'uncertain';
  let reason = 'insufficient_evidence';
  if (fatigued) {
    state = 'accumulating_fatigue';
    reason = 'load_outrunning_recovery';
  } else if (progressing && adherenceOk) {
    state = 'adapting';
    reason = responsePositive ? 'measured_performance_response' : 'adaptation_progressing';
  } else if (maintaining) {
    state = 'maintaining';
    reason = 'absorbing_current_load';
  } else if (detraining) {
    state = 'uncertain';
    reason = 'recorded_load_and_performance_fell';
  } else if (progressing && !adherenceOk) {
    state = 'uncertain';
    reason = 'response_positive_but_adherence_low';
  }

  const confidence =
    state === 'accumulating_fatigue'
      ? recovery.pace === 'lagging' && atlCtl !== null && atlCtl >= 1.3
        ? 'moderate'
        : 'low'
      : state === 'adapting'
        ? responsePositive && response?.status === 'authoritative'
          ? 'high'
          : responsePositive || classification?.confidence === 'moderate'
            ? 'moderate'
            : 'low'
        : state === 'maintaining'
          ? classification?.confidence ?? 'low'
          : 'low';

  // ---- what changed, each naming the field it rests on -------------------
  const whatChanged: { text: string; basis: string; provenance: 'measured' | 'calculated' | 'inference' }[] = [];

  if (latest) {
    whatChanged.push({
      text: latest.headline ? String(latest.headline) : `The week of ${latest.week_start} is recorded.`,
      basis: 'weekly.headline',
      provenance: 'inference',
    });
    if (latest.load_trend) {
      whatChanged.push({ text: String(latest.load_trend), basis: 'weekly.load_trend', provenance: 'calculated' });
    }
    if (prior && latest.recovery_pace && prior.recovery_pace && latest.recovery_pace !== prior.recovery_pace) {
      whatChanged.push({
        text: `Recovery pacing changed from one week to the next: ${prior.recovery_pace} then ${latest.recovery_pace}`,
        basis: 'weekly.recovery_pace',
        provenance: 'calculated',
      });
    }
  }

  if (primary?.coefficients && finite(primary.coefficients.ctl_pct_per_10)) {
    const change = primary.coefficients.ctl_pct_per_10 as number;
    whatChanged.push({
      text: `${primary.label} speed or power per heartbeat is associated with ${change > 0 ? '+' : ''}${change}% per 10 fitness points${interval ? ` (90% interval ${interval[0]}% to ${interval[1]}%)` : ''}.`,
      basis: 'response.coefficients',
      provenance: 'calculated',
    });
  }

  if (finite(performance.ef_delta_pct)) {
    whatChanged.push({
      text: `Measured efficiency changed ${performance.ef_delta_pct > 0 ? '+' : ''}${performance.ef_delta_pct}% across ${performance.sessions_recent ?? 0} comparable sessions.`,
      basis: 'adaptation.performance',
      provenance: 'measured',
    });
  }

  if (finite(tsb)) {
    whatChanged.push({
      text: `Form (TSB) sits at ${round(tsb as number)} with acute load at ${atlCtl === null ? 'not calculated' : `${atlCtl} times chronic load`}.`,
      basis: 'adaptation.load',
      provenance: 'calculated',
    });
  }

  if (finite(load.delta_pct)) {
    whatChanged.push({
      text: `Weekly load is ${load.delta_pct > 0 ? '+' : ''}${load.delta_pct}% against the prior four weeks.`,
      basis: 'adaptation.load.delta_pct',
      provenance: 'calculated',
    });
  }

  const anomalyItems = response?.anomalies?.items ?? [];
  if (anomalyItems.length) {
    whatChanged.push({
      text: `${anomalyItems.length} session${anomalyItems.length === 1 ? ' sits' : 's sit'} outside the established pattern; ${anomalyItems.length === 1 ? 'it is a reading' : 'they are readings'} to check, not conclusions.`,
      basis: 'response.anomalies',
      provenance: 'calculated',
    });
  }

  // ---- why, in two or three sentences ------------------------------------
  const pieces: string[] = [];
  if (state === 'accumulating_fatigue') {
    pieces.push(
      `Load is outrunning recovery: form is ${finite(tsb) ? round(tsb as number) : 'low'} and recovery pacing is ${recovery.pace ?? 'not recorded'}.`,
    );
    pieces.push('Performance in this state reads as suppressed rather than improved, so the current numbers are not evidence of adaptation.');
  } else if (state === 'adapting') {
    pieces.push(
      responsePositive
        ? 'Speed or power per heartbeat is moving with training load, and the model interval excludes no change.'
        : `The twelve-week assessment reads ${classification?.state ?? 'progressing'} across the recorded block.`,
    );
    pieces.push(
      recovery.pace === 'lagging'
        ? 'Recovery is lagging, so the gain is real but fragile.'
        : 'Recovery is keeping pace, which is what separates adaptation from accumulated fatigue.',
    );
  } else if (state === 'maintaining') {
    pieces.push('Training is being absorbed at the current level: load is steady and no measured performance change stands out.');
    pieces.push('Maintaining is a legitimate outcome; a change is only proposed when the evidence supports one.');
  } else {
    pieces.push(
      reason === 'recorded_load_and_performance_fell'
        ? 'Recorded load and performance both fell across the block, which reads as detraining rather than a response to training.'
        : 'The recorded evidence does not separate adaptation from noise.',
    );
    pieces.push(
      'More comparable sessions, recorded recovery and a stable plan are what would settle the reading.',
    );
  }

  // ---- evidence gaps -----------------------------------------------------
  const evidenceGaps: string[] = [];
  if (!response?.models?.length) {
    evidenceGaps.push('No personal performance model is fitted, so the performance side of this picture is missing.');
  } else if (provisional) {
    evidenceGaps.push('The personal model is provisional, so the performance side is reported with its uncertainty.');
  }
  if (!classification) {
    evidenceGaps.push('No twelve-week adaptation assessment exists yet, so the multi-week side is missing.');
  }
  if (!latest) {
    evidenceGaps.push('No stored weekly synthesis exists, so there is no week-level narrative to connect.');
  }
  if (!recovery.available) {
    evidenceGaps.push('Recovery was recorded too few days to judge whether it is keeping pace.');
  }
  if (!adherence.available) {
    evidenceGaps.push('No planned sessions are scheduled, so plan completion cannot be part of the picture.');
  }

  return {
    state,
    label: STATE_LABELS[state],
    description: STATE_DESCRIPTIONS[state],
    reason,
    confidence,
    direction: classification?.state ?? null,
    headline:
      state === 'adapting'
        ? 'Training is producing a measurable response'
        : state === 'maintaining'
          ? 'Training is being absorbed at the current level'
          : state === 'accumulating_fatigue'
            ? 'Fatigue is accumulating faster than adaptation'
            : 'The response is not yet readable',
    why: pieces.join(' ').slice(0, 900),
    what_changed: whatChanged.slice(0, 7),
    weeks_connected: rows.length,
    latest_week: latest
      ? { week_start: latest.week_start, status: latest.status ?? null, headline: latest.headline ?? null }
      : null,
    inputs: {
      response_status: response?.status ?? null,
      adaptation_state: classification?.state ?? null,
      load_direction: loadDirection(adaptation),
      tsb,
      atl_ctl_ratio: atlCtl,
      adherence_pct: adherence.available ? adherence.completion_pct ?? null : null,
      readiness_delta: readinessDelta,
    },
    evidence_gaps: evidenceGaps,
    narrative_source: 'deterministic',
    note:
      'Stored weekly syntheses are referenced here, not regenerated. This is the single combined reading for the period; the weekly and twelve-week views remain the detailed records behind it.',
  };
}