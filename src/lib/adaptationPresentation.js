// src/lib/adaptationPresentation.js
// Athlete-facing presentation of the adaptation record. Formatting and labels only:
// no calculation happens here, so the card can never disagree with the engine.

const STATE_COPY = {
  progressing: {
    label: 'Progressing',
    tone: 'success',
    blurb: 'A measured performance signal is improving.',
  },
  maintaining: {
    label: 'Maintaining',
    tone: 'primary',
    blurb: 'Training is being absorbed without a measured change either way.',
  },
  detraining: {
    label: 'Detraining',
    tone: 'warning',
    blurb: 'Measured performance or sustained training load has fallen.',
  },
  uncertain: {
    label: 'Uncertain',
    tone: 'muted',
    blurb: 'The recorded evidence does not establish a direction yet.',
  },
};

const DECISION_COPY = {
  reduce: 'Reduce the next session',
  progress: 'Progress the next session',
  rebuild: 'Reintroduce load gradually',
  preserve: 'No change warranted',
  insufficient_evidence: 'Not enough evidence to change',
  defer: 'Deferred while a hold applies',
};

export function provenanceLabel(provenance) {
  if (provenance === 'measured') return 'Measured';
  if (provenance === 'calculated') return 'Calculated';
  return 'Inference';
}

export function stateLabel(state) {
  return STATE_COPY[state]?.label ?? 'Uncertain';
}

export function decisionLabel(decision) {
  return DECISION_COPY[decision] ?? 'No change warranted';
}

function cleanItems(list) {
  return Array.isArray(list)
    ? list
        .filter((item) => item && typeof item.text === 'string' && item.text.trim())
        .map((item) => ({
          text: item.text.trim(),
          basis: typeof item.basis === 'string' ? item.basis.trim() : '',
          provenance: item.provenance === 'measured' || item.provenance === 'calculated' ? item.provenance : 'inference',
          provenanceLabel: provenanceLabel(item.provenance),
        }))
    : [];
}

function cleanSignals(list) {
  if (!Array.isArray(list)) return [];
  return list.map((signal) => ({
    key: signal.key,
    label: signal.label,
    value: typeof signal.value === 'number' ? signal.value : null,
    unit: signal.unit || '',
    trend: signal.trend || 'unknown',
    provenance: signal.provenance === 'measured' ? 'measured' : 'calculated',
    provenanceLabel: provenanceLabel(signal.provenance),
    text: typeof signal.text === 'string' ? signal.text : '',
  }));
}

export function presentAdaptation(record) {
  if (!record) {
    return {
      state: 'missing',
      stateLabel: 'Not built yet',
      tone: 'muted',
      confidence: null,
      headline: '',
      summary: '',
      signals: [],
      working: [],
      notWorking: [],
      gaps: [],
      whatWouldChangeIt: [],
      weeklyHistory: [],
      proposal: null,
      generatedAt: null,
      sufficient: false,
    };
  }

  const state = STATE_COPY[record.state] ? record.state : 'uncertain';
  const copy = STATE_COPY[state];
  const proposal = record.proposal && typeof record.proposal === 'object' ? record.proposal : null;

  return {
    state: record.status === 'insufficient' ? 'uncertain' : state,
    stateLabel: copy.label,
    tone: copy.tone,
    blurb: copy.blurb,
    confidence: typeof record.confidence === 'string' ? record.confidence : 'low',
    headline: typeof record.headline === 'string' ? record.headline : '',
    summary: typeof record.summary === 'string' ? record.summary : '',
    explanation: typeof record.explanation === 'string' ? record.explanation : '',
    signals: cleanSignals(record.signals),
    working: cleanItems(record.working),
    notWorking: cleanItems(record.not_working),
    gaps: Array.isArray(record.evidence_gaps) ? record.evidence_gaps.filter((gap) => typeof gap === 'string') : [],
    whatWouldChangeIt: Array.isArray(record.what_would_change_it)
      ? record.what_would_change_it.filter((item) => typeof item === 'string')
      : [],
    weeklyHistory: Array.isArray(record.weekly_history)
      ? record.weekly_history.filter((row) => row && typeof row.week_start === 'string')
      : [],
    proposal: proposal
      ? {
          decision: proposal.decision || 'preserve',
          decisionLabel: decisionLabel(proposal.decision),
          warranted: proposal.warranted === true,
          headline: typeof proposal.headline === 'string' ? proposal.headline : '',
          summary: typeof proposal.summary === 'string' ? proposal.summary : '',
          confidence: proposal.confidence || 'low',
          proposals: Array.isArray(proposal.proposals) ? proposal.proposals : [],
          evidence: Array.isArray(proposal.evidence) ? proposal.evidence : [],
          tradeOffs: Array.isArray(proposal.trade_offs) ? proposal.trade_offs : [],
          limitations: Array.isArray(proposal.limitations) ? proposal.limitations : [],
          noChangeReason: proposal.no_change_reason || null,
        }
      : null,
    generatedAt: record.generated_at || record.updated_date || record.created_date || null,
    sufficient: record.status !== 'insufficient',
  };
}


const COVERAGE_LABELS = {
  training: { label: 'Training history', detail: (item) => `${item.observed ?? 0} of ${item.required ?? 0} required weeks with recorded training.` },
  performance: { label: 'Comparable performance', detail: (item) => `${item.observed_recent ?? 0} recent and ${item.observed_prior ?? 0} prior eligible sessions; ${item.reason === 'sport_mix_shift' ? 'sport mix changed between comparison blocks.' : item.reason === 'no_stream_sessions' ? 'no suitable stream-recorded sessions.' : item.reason === 'insufficient_sessions' ? 'not enough comparable sessions in both blocks.' : item.reason ? item.reason.replaceAll('_', ' ') + '.' : 'comparison available.'}` },
  recovery: { label: 'Recovery data', detail: (item) => `${item.observed ?? 0} of ${item.required ?? 0} required days recorded in the ${item.window_days ?? 14}-day window.` },
  adherence: { label: 'Plan adherence', detail: (item) => item.status === 'not_linked' ? 'No active plan is linked; completion is not assessed.' : `${item.observed ?? 0} settled planned sessions recorded; ${item.has_active_plan ? 'plan linked.' : 'no active plan currently linked.'}` },
};
const COVERAGE_STATUS = {
  adequate: 'Adequate',
  limited: 'Limited',
  missing: 'Missing',
  not_linked: 'Not linked',
};

export function presentEvidenceCoverage(coverage) {
  if (!coverage || typeof coverage !== 'object') return [];
  return Object.entries(COVERAGE_LABELS)
    .filter(([key]) => coverage[key] && typeof coverage[key] === 'object')
    .map(([key, config]) => {
      const item = coverage[key];
      const status = COVERAGE_STATUS[item.status] || 'Unknown';
      return {
        key,
        label: config.label,
        status,
        detail: config.detail(item),
        tone: item.status === 'adequate' ? 'success' : item.status === 'not_linked' ? 'muted' : 'warning',
      };
    });
}

export function signalValueLabel(signal) {
  if (signal.value === null || signal.value === undefined) return 'Not measured';
  if (signal.key === 'load' || signal.key === 'performance') {
    return `${signal.value > 0 ? '+' : ''}${signal.value}%`;
  }
  if (signal.key === 'recovery') {
    return `${signal.value > 0 ? '+' : ''}${signal.value}`;
  }
  return `${signal.value}`;
}