// Deterministic briefing facts. This module never sends raw injury history,
// message text, journal records, symptoms or personal identifiers to an LLM.
const DAY = 86400000;
const number = (x: unknown): number | null => typeof x === 'number' && Number.isFinite(x) ? x : null;
const dayMs = (date: unknown) => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const time = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? time : null;
};
const safeMinutes = (s: any) => {
  const v = number(s?.duration_seconds) !== null ? s.duration_seconds / 60 : number(s?.duration_minutes);
  return v !== null && v >= 0 && v <= 1440 ? v : null;
};
const round = (v: number) => Math.round(v);
export function buildBriefingEvidence(
  athlete: any, workouts: any[], metrics: any[], coachMessages: any[], today: string,
  options: {
    historyTruncated?: boolean;
    metricsTruncated?: boolean;
    messagesUnavailable?: boolean;
    weekly?: any;
    adaptation?: any;
  } = {},
) {
  const now = dayMs(today);
  if (now === null || !Array.isArray(workouts) || !Array.isArray(metrics) || !Array.isArray(coachMessages)) {
    return { state: 'unavailable' as const };
  }
  const rows = workouts.filter(s => s && dayMs(s.date) !== null &&
    dayMs(s.date)! <= now && dayMs(s.date)! > now - 14 * DAY && safeMinutes(s) !== null);
  const newest = rows.filter(s => dayMs(s.date)! > now - 7 * DAY);
  const prior = rows.filter(s => dayMs(s.date)! <= now - 7 * DAY);
  const sum = (set: any[]) => round(set.reduce((a, s) => a + safeMinutes(s)!, 0));
  const recent = sum(newest), previous = sum(prior);
  const sports: Record<string, number> = {};
  for (const s of rows) {
    const sport = typeof s.sport === 'string' && /^[a-z_]{1,40}$/i.test(s.sport)
      ? s.sport.toLowerCase() : 'unclassified';
    sports[sport] = (sports[sport] || 0) + 1;
  }

  // Distinguish a recorded injury history from current clearance. Text is
  // classified within a trusted service boundary and is never copied out.
  const recordedInjuryHistory = typeof athlete?.injury_history === 'string' &&
    athlete.injury_history.trim().length > 0;
  const clearedAt = Date.parse(athlete?.coach_hold_cleared_at || '');
  const coachingRecent = coachMessages.filter(m => {
    const t = Date.parse(m?.created_date || '');
    return Number.isFinite(t) && t <= now + DAY && (!Number.isFinite(clearedAt) || t > clearedAt) &&
      t >= now - 14 * DAY && typeof m?.content_text === 'string';
  });
  const restrictionTerms = /\b(no running|stop running|cannot run|can't run|hold running|pause running|return.to.run|rehab|physio|injur|stress fracture)\b/i;
  const cautionTerms = /\b(sore|niggle|tightness|monitor pain|back off|deload|recovery week)\b/i;
  const restriction = coachingRecent.some(m => restrictionTerms.test(m.content_text))
    ? 'restriction_mentioned'
    : coachingRecent.some(m => cautionTerms.test(m.content_text))
      ? 'caution_mentioned' : 'not_verified';
  const injuryContext = options.messagesUnavailable ? 'unknown' :
    restriction !== 'not_verified' ? restriction :
    recordedInjuryHistory ? 'history_recorded_status_unverified' : 'not_verified';

  const latestMetrics = metrics.filter(m => dayMs(m?.date) !== null && dayMs(m.date)! >= now - DAY &&
    dayMs(m.date)! <= now);
  const latest = latestMetrics.sort((a,b) => b.date.localeCompare(a.date))[0] || null;
  const ctl = number(latest?.calculated_ctl);
  const readiness = number(latest?.readiness_score);
  const validCtl = ctl !== null && ctl >= 0 && ctl <= 1000;
  const validReadiness = readiness !== null && readiness >= 0 && readiness <= 100;
  const coverageIncomplete = options.historyTruncated === true || options.metricsTruncated === true;
  const recentWorkouts = newest.length;
  const insufficientComparison = coverageIncomplete || !prior.length || !recentWorkouts;
  return {
    state: 'observational_only' as const,
    as_of: today,
    sessions_last_14d: rows.length,
    last_7d: { workouts: recentWorkouts, minutes: recent },
    previous_7d: { workouts: prior.length, minutes: previous },
    volume_comparison: insufficientComparison ? 'insufficient_observations'
      : recent < previous ? 'lower_recorded_minutes' : recent > previous ? 'higher_recorded_minutes' : 'equal_recorded_minutes',
    sports,
    modelled_ctl: validCtl ? round(ctl!) : null,
    readiness_value: validReadiness ? round(readiness!) : null,
    injury_context: injuryContext,
    recorded_injury_history: recordedInjuryHistory,
    constraints: {
      do_not_infer_rehab_success: true,
      do_not_infer_injury_resolution: true,
      do_not_recommend_progression: injuryContext !== 'not_verified',
      incomplete_coverage: coverageIncomplete,
      unrecorded_days_are_not_rest: true,
    },
    // Authoritative continuity sources, already reduced to text and values by the
    // handler. Never raw rows, identifiers or athlete-authored notes.
    weekly: options.weekly ?? null,
    adaptation: options.adaptation ?? null,
  };
}

export function deterministicBriefing(evidence: any) {
  if (evidence.state !== 'observational_only') return null;
  const context = evidence.injury_context;
  const caution = context !== 'not_verified';
  const recorded = evidence.last_7d;
  const prev = evidence.previous_7d;
  const comparison = evidence.volume_comparison === 'insufficient_observations'
    ? 'There is not enough comparable recorded training to establish a reliable week-to-week trend.'
    : `You recorded ${recorded.minutes} minutes over the past seven days versus ${prev.minutes} minutes in the preceding week.`;
  const contextLine = context === 'restriction_mentioned'
    ? 'A recent coaching conversation mentions a restriction or rehabilitation context. This is not proof of current clearance; any existing restrictions take priority.'
    : context === 'caution_mentioned'
      ? 'Recent coaching messages flag a caution. The appropriate training response depends on current symptoms and restrictions.'
      : context === 'history_recorded_status_unverified'
        ? 'Your profile contains injury history, but your current restrictions and reason for training changes are not verified here.'
        : context === 'unknown'
          ? 'Current injury or coaching restrictions could not be verified.'
          : 'The reason for any change in training volume is not established from recorded sessions alone.';
  const model = evidence.modelled_ctl !== null
    ? 'Your CTL is a modelled training-load estimate, not a direct measurement of fitness or recovery.'
    : 'There is no recent verified CTL value to interpret.';
  const action = caution
    ? 'Confirm your current symptoms and any return-to-training restrictions before changing volume or intensity.'
    : 'Check whether changes were intentional and whether any workouts are missing before adjusting your plan.';
  // The stored weekly synthesis is the authoritative statement of this week, and the
  // adaptation record is authoritative for the multi-week direction. Neither is
  // recomputed here, so the briefing cannot disagree with the cards that show them.
  const weekLine = evidence.weekly?.available && evidence.weekly.headline
    ? evidence.weekly.headline
    : comparison;
  const trendLine = evidence.adaptation?.available
    ? `Across recent weeks the recorded signals read ${evidence.adaptation.state} at ${evidence.adaptation.confidence} confidence.`
    : '';
  return {
    assessment: [weekLine, trendLine, contextLine].filter(Boolean).join(' '),
    next_step: action,
    evidence_note: model,
    highlights: [{ tone: 'neutral', title: 'Recorded training', text: comparison },
      { tone: caution ? 'warning' : 'neutral', title: 'Coaching context', text: contextLine }],
    confidence: evidence.constraints.incomplete_coverage ? 'incomplete_records' : 'observational_only',
  };
}

export function briefingIsGrounded(candidate: any, evidence: any) {
  if (!candidate || typeof candidate.assessment !== 'string' ||
    candidate.assessment.length > 580 || !candidate.assessment.trim() ||
    typeof candidate.next_step !== 'string' || candidate.next_step.length > 220) return false;
  const content = candidate.assessment + ' ' + candidate.next_step;
  // Modelled scores are not physiological diagnoses, and no clearance is inferred.
  if (/fitness (?:has |is |will )?(?:fallen|declin|lost)|losing (?:your )?fitness|ready to (?:race|train hard)|cleared to|injury (?:is |has )?(?:healed|resolved)|you (?:must|should) (?:increase|push|ramp)|(?:recovery|maintenance) phase rather than building/i.test(content)) return false;
  if (evidence.injury_context !== 'not_verified' &&
    /(?:increase|build|push|ramp|progress|resume) (?:your |the )?(?:volume|intensity|running|training|load)/i.test(content)) return false;
  // The adaptation record decides direction. A model may not upgrade an uncertain or
  // detraining block into progress, nor invent a decline the data did not measure.
  const adaptation = evidence.adaptation;
  if (adaptation?.available) {
    if (adaptation.state !== 'detraining' &&
      /(?:detrain|losing (?:your )?fitness|fitness (?:has |is )?(?:fallen|declin))/i.test(content)) return false;
    if (adaptation.state !== 'progressing' &&
      /(?:you (?:are|'re) (?:progressing|improving)|(?:training|fitness) (?:is|has) (?:progressing|improving|improved)|clear progress|gaining fitness)/i.test(content)) return false;
    if (adaptation.performance_available === false &&
      /(?:measured|proven) (?:improvement|progress)|speed per heartbeat/i.test(content)) return false;
  }
  return true;
}