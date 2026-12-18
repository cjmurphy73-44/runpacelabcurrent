// src/lib/responsePresentation.js
// Athlete-facing presentation of the individual response record. Formatting and
// labels only: no calculation happens here, so the view can never disagree with
// the fitted model. Authority is never upgraded in the browser.

export const STATUS_COPY = {
  authoritative: {
    label: 'Calibrated',
    tone: 'success',
    blurb: 'This model predicts better than a simple trend on sessions it did not see.',
  },
  provisional: {
    label: 'Provisional',
    tone: 'warning',
    blurb: 'A personal model is fitted, but it has not earned authority yet.',
  },
  insufficient: {
    label: 'Not enough evidence',
    tone: 'muted',
    blurb: 'Too few comparable recorded sessions to fit a personal response.',
  },
};

const GATE_COPY = {
  sessions_below_minimum: 'more comparable sessions',
  span_too_short: 'a longer recording span',
  ctl_range_too_narrow: 'a wider change in training load',
  fit_unavailable: 'enough variation to fit a model',
  no_out_of_sample_improvement: 'prediction better than a simple trend',
  slope_interval_includes_zero: 'a response distinguishable from none',
};

const MODEL_STATUS = {
  authoritative: 'Calibrated',
  provisional: 'Provisional',
  insufficient: 'Not fitted',
};

export const DOMAIN_LABELS = {
  easy: 'Easy aerobic',
  long: 'Long aerobic',
  threshold: 'Threshold',
  interval: 'Interval',
  unknown: 'Unclassified',
};

export const COMPARABILITY_REASONS = {
  unsupported_sport: 'Sport not modelled',
  too_short: 'Shorter than the comparison minimum',
  no_reliable_heart_rate: 'No reliable heart rate',
  implausible_heart_rate: 'Heart rate outside the plausible range',
  no_power: 'No power recorded',
  no_distance: 'No distance recorded',
  unstable_effort: 'Pace and heart rate drifted apart',
  environment_extreme: 'Heat, cold or humidity',
  intensity_unclassified: 'Intensity unclassified',
};

export const INTELLIGENCE_STATE_CLASS = {
  adapting: 'border-success/40 bg-success/10 text-success',
  maintaining: 'border-primary/40 bg-primary/10 text-primary',
  accumulating_fatigue: 'border-danger/40 bg-danger/10 text-danger',
  uncertain: 'border-border bg-secondary/40 text-muted-foreground',
};

export function domainLabel(domain) {
  return DOMAIN_LABELS[domain] ?? String(domain ?? '').replace(/_/g, ' ');
}

export function comparabilityReasonLabel(reason) {
  return COMPARABILITY_REASONS[reason] ?? String(reason ?? '').replace(/_/g, ' ');
}

export function gateReasonLabel(reason) {
  return GATE_COPY[reason] ?? String(reason ?? '').replace(/_/g, ' ');
}

export function modelStatusLabel(status) {
  return MODEL_STATUS[status] ?? 'Not fitted';
}

export function statusCopy(status) {
  return STATUS_COPY[status] ?? STATUS_COPY.insufficient;
}

export function formatPct(value, { signed = true } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'not available';
  const rounded = Math.round(value * 10) / 10;
  const sign = signed && rounded > 0 ? '+' : '';
  return `${sign}${rounded}%`;
}

export function formatInterval(interval) {
  if (!Array.isArray(interval) || interval.length !== 2) return '';
  const [low, high] = interval;
  if (typeof low !== 'number' || typeof high !== 'number') return '';
  return `${formatPct(low)} to ${formatPct(high)}`;
}

export function formatHorizon(days) {
  if (typeof days !== 'number' || !Number.isFinite(days)) return '';
  if (days < 14) return `${Math.round(days)} days`;
  const weeks = Math.round(days / 7);
  return `${weeks} week${weeks === 1 ? '' : 's'}`;
}

function parseJson(value, fallback) {
  if (typeof value !== 'string') return value && typeof value === 'object' ? value : fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function presentModel(model) {
  const coefficients = model?.coefficients ?? null;
  const validation = model?.validation ?? null;
  return {
    sport: model?.sport ?? 'other',
    label: model?.label ?? 'Endurance',
    unit: model?.unit ?? '',
    status: model?.status ?? 'insufficient',
    statusLabel: modelStatusLabel(model?.status),
    confidence: model?.confidence ?? 'low',
    sessions: model?.sessions ?? 0,
    streamSharePct: model?.stream_share_pct ?? null,
    spanDays: model?.span_days ?? 0,
    ctlRange: model?.ctl_range ?? 0,
    fatigueTerm: model?.fatigue_term === true,
    r2: model?.fit?.r2 ?? null,
    residualSd: model?.fit?.residual_sd_log ?? null,
    slopePctPer10: coefficients?.ctl_pct_per_10 ?? null,
    slopeInterval: coefficients?.ctl_ci_pct_per_10 ?? null,
    fatiguePctPer10: coefficients?.tsb_pct_per_10 ?? null,
    fatigueInterval: coefficients?.tsb_ci_pct_per_10 ?? null,
    validation: validation
      ? {
          improvementPct: validation.improvement_pct ?? null,
          baseline: validation.baseline ?? null,
          baselineLabel: validation.baseline === 'time_trend' ? 'a simple time trend' : 'your own average',
          mae: validation.mae_log ?? null,
          baselineMae: validation.baseline_mae_log ?? null,
          folds: validation.folds ?? 0,
          beatsBaseline: validation.beats_baseline === true,
        }
      : null,
    gateReasons: Array.isArray(model?.gate?.reasons) ? model.gate.reasons.map(gateReasonLabel) : [],
    reference: model?.reference ?? null,
  };
}

export function presentResponse(record) {
  if (!record) {
    return {
      status: 'missing',
      statusLabel: 'Not built yet',
      tone: 'muted',
      blurb: '',
      headline: '',
      summary: '',
      models: [],
      forecast: { available: false, scenarios: [], authority: 'insufficient' },
      anomalies: { available: false, items: [], note: null },
      simulation: { available: false },
      intelligence: { available: false, state: 'uncertain', label: 'Uncertain response', whatChanged: [], gaps: [], note: '' },
      comparability: null,
      domains: [],
      development: { available: false, sports: [], gaps: [], note: '' },
      trajectory: { available: false, readiness: { available: false, components: [] }, gaps: [] },
      currentForm: null,
      gaps: [],
      limitations: [],
      generatedAt: null,
    };
  }

  const copy = statusCopy(record.status);
  const models = parseJson(record.models_json, []);
  const forecast = parseJson(record.forecast_json, { available: false, scenarios: [] });
  const anomalies = parseJson(record.anomalies_json, { available: false, items: [] });
  const simulation = parseJson(record.simulation_json, { available: false });
  const intelligence = parseJson(record.intelligence_json, null);
  const comparability = parseJson(record.comparability_json, null);
  const domains = parseJson(record.domains_json, []);
  const development = parseJson(record.development_json, null);
  const trajectory = parseJson(record.trajectory_json, null);

  return {
    status: record.status ?? 'insufficient',
    statusLabel: copy.label,
    tone: copy.tone,
    blurb: copy.blurb,
    headline: typeof record.headline === 'string' ? record.headline : '',
    summary: typeof record.summary === 'string' ? record.summary : '',
    models: Array.isArray(models) ? models.map(presentModel) : [],
    forecast: {
      available: forecast?.available === true,
      reason: forecast?.reason ?? null,
      authority: forecast?.authority ?? record.status ?? 'insufficient',
      intervalLevel: forecast?.interval_level ?? 0.8,
      scenarios: Array.isArray(forecast?.scenarios)
        ? forecast.scenarios.map((scenario) => ({
            label: scenario?.label ?? '',
            basis: scenario?.basis ?? '',
            horizonDays: scenario?.horizon_days ?? null,
            horizonLabel: formatHorizon(scenario?.horizon_days),
            changePct: scenario?.change_pct ?? null,
            interval: Array.isArray(scenario?.interval_pct) ? scenario.interval_pct : null,
            intervalLabel: formatInterval(scenario?.interval_pct),
          }))
        : [],
    },
    anomalies: {
      available: anomalies?.available === true,
      reason: anomalies?.reason ?? null,
      recentSessions: anomalies?.recent_sessions ?? 0,
      items: Array.isArray(anomalies?.items)
        ? anomalies.items.map((item) => ({
            kind: item?.kind ?? 'session',
            date: item?.date ?? null,
            direction: item?.direction ?? 'above',
            changePct: item?.change_pct ?? null,
            text: typeof item?.text === 'string' ? item.text : '',
          }))
        : [],
      note: typeof anomalies?.note === 'string' ? anomalies.note : null,
    },
    simulation: simulation && typeof simulation === 'object' ? simulation : { available: false },
    intelligence:
      intelligence && typeof intelligence === 'object'
        ? {
            available: true,
            state: intelligence.state ?? 'uncertain',
            label: intelligence.label ?? 'Uncertain response',
            description: intelligence.description ?? '',
            confidence: intelligence.confidence ?? 'low',
            headline: intelligence.headline ?? '',
            why: typeof intelligence.why === 'string' ? intelligence.why : '',
            whatChanged: Array.isArray(intelligence.what_changed)
              ? intelligence.what_changed
                  .map((item) => ({
                    text: typeof item?.text === 'string' ? item.text : '',
                    basis: typeof item?.basis === 'string' ? item.basis : '',
                    provenance: item?.provenance ?? 'calculated',
                  }))
                  .filter((item) => item.text)
              : [],
            weeksConnected: intelligence.weeks_connected ?? 0,
            latestWeek: intelligence.latest_week ?? null,
            gaps: Array.isArray(intelligence.evidence_gaps)
              ? intelligence.evidence_gaps.filter((gap) => typeof gap === 'string')
              : [],
            note: typeof intelligence.note === 'string' ? intelligence.note : '',
          }
        : { available: false, state: 'uncertain', label: 'Uncertain response', whatChanged: [], gaps: [], note: '' },
    comparability:
      comparability && typeof comparability === 'object'
        ? {
            assessed: comparability.assessed ?? 0,
            comparable: comparability.comparable ?? 0,
            excluded: comparability.excluded ?? 0,
            comparablePct: comparability.comparable_pct ?? null,
            streamSharePct: comparability.stream_share_pct ?? null,
            reasons: Object.entries(comparability.by_reason ?? {})
              .map(([key, count]) => ({ key, label: comparabilityReasonLabel(key), count: Number(count) || 0 }))
              .filter((entry) => entry.count > 0)
              .sort((a, b) => b.count - a.count),
            domains: Object.entries(comparability.by_domain ?? {})
              .map(([key, count]) => ({ key, label: domainLabel(key), count: Number(count) || 0 }))
              .filter((entry) => entry.count > 0),
            environmentFlagged: comparability.environment_flagged ?? 0,
            terrainFlagged: comparability.terrain_flagged ?? 0,
            elevationRecorded: comparability.elevation_recorded === true,
            note: typeof comparability.note === 'string' ? comparability.note : '',
          }
        : null,
    domains: Array.isArray(domains)
      ? domains.map((entry) => ({
          sport: entry?.sport ?? 'other',
          domain: entry?.domain ?? 'unknown',
          label: entry?.label ?? 'Endurance',
          sessions: entry?.sessions ?? 0,
          status: entry?.status ?? 'insufficient',
          statusLabel: modelStatusLabel(entry?.status),
          streamSharePct: entry?.stream_share_pct ?? null,
          spanDays: entry?.span_days ?? 0,
          slopePctPer10: entry?.coefficients?.ctl_pct_per_10 ?? null,
          slopeInterval: entry?.coefficients?.ctl_ci_pct_per_10 ?? null,
          gateReasons: Array.isArray(entry?.gate?.reasons) ? entry.gate.reasons.map(gateReasonLabel) : [],
        }))
      : [],
    development:
      development && typeof development === 'object'
        ? {
            available: development.available === true,
            note: typeof development.note === 'string' ? development.note : '',
            comparableSessions: development.comparable_aerobic_sessions ?? 0,
            sports: Array.isArray(development.sports)
              ? development.sports.map((sport) => ({
                  sport: sport?.sport ?? 'other',
                  label: sport?.label ?? 'Endurance',
                  available: sport?.available === true,
                  sessions: sport?.sessions ?? 0,
                  spanDays: sport?.span_days ?? 0,
                  changePct: sport?.change_pct ?? null,
                  slopePctPer30d: sport?.slope_pct_per_30d ?? null,
                  trend: sport?.trend ?? 'insufficient',
                  decouplingAvgPct: sport?.decoupling_avg_pct ?? null,
                  decouplingState: sport?.decoupling_state ?? 'not_recorded',
                  confidence: sport?.confidence ?? 'low',
                  distribution: sport?.distribution ?? null,
                }))
              : [],
            gaps: Array.isArray(development.evidence_gaps)
              ? development.evidence_gaps.filter((gap) => typeof gap === 'string')
              : [],
          }
        : { available: false, sports: [], gaps: [], note: '' },
    trajectory:
      trajectory && typeof trajectory === 'object'
        ? {
            available: trajectory.available === true,
            authority: trajectory.authority ?? 'insufficient',
            direction: trajectory.direction ?? 'unknown',
            expectedChangePct: trajectory.expected_change_pct ?? null,
            interval: Array.isArray(trajectory.interval_pct) ? trajectory.interval_pct : null,
            intervalLabel: formatInterval(trajectory.interval_pct),
            horizonDays: trajectory.horizon_days ?? null,
            horizonLabel: formatHorizon(trajectory.horizon_days),
            basis: trajectory.basis ?? null,
            readiness: {
              available: trajectory.readiness?.available === true,
              score: trajectory.readiness?.score ?? null,
              status: trajectory.readiness?.status ?? 'unknown',
              components: Array.isArray(trajectory.readiness?.components)
                ? trajectory.readiness.components.map((component) => ({
                    key: component?.key ?? 'component',
                    label: component?.label ?? 'Component',
                    score: component?.score ?? 0,
                    detail: component?.detail ?? '',
                  }))
                : [],
              note: trajectory.readiness?.note ?? '',
            },
            gaps: Array.isArray(trajectory.evidence_gaps)
              ? trajectory.evidence_gaps.filter((gap) => typeof gap === 'string')
              : [],
          }
        : { available: false, readiness: { available: false, components: [] }, gaps: [] },
    currentForm: record.current_form ?? null,
    gaps: Array.isArray(record.evidence_gaps) ? record.evidence_gaps.filter((gap) => typeof gap === 'string') : [],
    limitations: Array.isArray(record.limitations) ? record.limitations.filter((item) => typeof item === 'string') : [],
    generatedAt: record.generated_at || record.updated_date || record.created_date || null,
  };
}