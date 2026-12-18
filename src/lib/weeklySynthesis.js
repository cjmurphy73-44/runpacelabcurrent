// src/lib/weeklySynthesis.js
// Athlete-facing presentation of the weekly synthesis record. The week window is
// computed here from the athlete's own clock so the card and the backend agree on
// which seven days "this week" means; everything else is formatting and state.

export const WEEK_DAYS = 7;
const CALENDAR = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isCalendarDate(value) {
  if (typeof value !== 'string' || !CALENDAR.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const back = new Date(Date.UTC(y, m - 1, d));
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d;
}

export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** 0 = Monday … 6 = Sunday. */
export function dayOfWeek(date) {
  const [y, m, d] = date.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function weekStartOf(date) {
  return addDays(date, -dayOfWeek(date));
}

export function weekWindow(start) {
  const dates = Array.from({ length: WEEK_DAYS }, (_, i) => addDays(start, i));
  return { start, end: dates[WEEK_DAYS - 1], dates };
}

/** The athlete's local calendar date, which is what decides their week. */
export function todayLocalISO(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function weekRangeLabel(start, end) {
  if (!isCalendarDate(start) || !isCalendarDate(end)) return '';
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  if (sy !== ey) return `${sd} ${MONTHS[sm - 1]} ${sy} - ${ed} ${MONTHS[em - 1]} ${ey}`;
  if (sm !== em) return `${sd} ${MONTHS[sm - 1]} - ${ed} ${MONTHS[em - 1]} ${ey}`;
  return `${sd}-${ed} ${MONTHS[sm - 1]} ${sy}`;
}

/**
 * One summary per athlete-week. If duplicate records exist for the same week the
 * newest wins and records from any other week are ignored.
 */
export function selectWeekRecord(records, athleteId, weekStart) {
  if (!Array.isArray(records)) return null;
  const matches = records.filter(
    (record) => record && record.athlete_id === athleteId && record.week_start === weekStart,
  );
  if (!matches.length) return null;
  return matches.sort((a, b) => {
    const left = a.generated_at || a.created_date || '';
    const right = b.generated_at || b.created_date || '';
    return left < right ? 1 : left > right ? -1 : 0;
  })[0];
}

const SECTION_LABELS = {
  completed_vs_planned: 'Completed vs planned',
  load_trend: 'Training load',
  recovery_pace: 'Recovery pacing',
};

const cleanList = (value) =>
  Array.isArray(value)
    ? value
        .filter((item) => item && typeof item.text === 'string' && item.text.trim())
        .map((item) => ({
          text: item.text.trim(),
          basis: typeof item.basis === 'string' ? item.basis.trim() : '',
          basisLabel: basisLabel(item.basis),
        }))
    : [];

export function basisLabel(basis) {
  const value = typeof basis === 'string' ? basis : '';
  if (value.startsWith('baseline.')) return '4-week baseline';
  if (value.startsWith('plan.')) return 'Planned sessions';
  if (value.startsWith('recovery.')) return 'Recorded recovery';
  if (value.startsWith('load_state.')) return 'Load state';
  if (value.startsWith('sessions.')) return 'Session record';
  if (value.startsWith('totals.')) return 'Week totals';
  if (value.startsWith('week.')) return 'Week window';
  return 'Recorded evidence';
}

/** The one number that carries each section, so the card can be read at a glance. */
function sectionMetric(key, sample) {
  if (!sample) return { value: null, unit: '' };
  if (key === 'completed_vs_planned') {
    if (sample.plan_available) {
      return { value: `${sample.plan_completed ?? 0}/${sample.plan_planned ?? 0}`, unit: 'planned done' };
    }
    return {
      value: `${sample.sessions ?? 0}`,
      unit: sample.plan_active ? 'no plan sessions' : 'sessions recorded',
    };
  }
  if (key === 'load_trend') {
    if (typeof sample.load !== 'number' || !sample.load) return { value: null, unit: '' };
    return {
      value: `${Math.round(sample.load)}`,
      unit: sample.week_partial ? 'load so far' : 'load this week',
    };
  }
  if (key === 'recovery_pace') {
    if (typeof sample.readiness_avg !== 'number') return { value: null, unit: '' };
    return {
      value: `${sample.readiness_avg}`,
      unit: `readiness, ${sample.recovery_days ?? 0} days`,
    };
  }
  return { value: null, unit: '' };
}

export function presentWeeklySynthesis(record) {
  if (!record) {
    return {
      state: 'missing',
      sections: [],
      improving: [],
      attention: [],
      nextWeek: [],
      gaps: [],
      topSessions: [],
      sample: null,
      partial: false,
      weekStart: null,
      weekEnd: null,
      rangeLabel: '',
    };
  }

  const status = record.status || 'pending';
  const state =
    status === 'complete' ? 'complete' : status === 'insufficient' ? 'insufficient' : 'pending';

  const sample = record.sample && typeof record.sample === 'object' ? record.sample : null;

  const sections = Object.entries(SECTION_LABELS)
    .filter(([key]) => typeof record[key] === 'string' && record[key].trim())
    .map(([key, label]) => ({ key, label, text: record[key].trim(), ...sectionMetric(key, sample) }));

  const nextWeek = Array.isArray(record.next_week)
    ? record.next_week
        .filter((step) => step && typeof step.action === 'string' && step.action.trim())
        .map((step) => ({
          action: step.action.trim(),
          basis: typeof step.basis === 'string' ? step.basis.trim() : '',
          basisLabel: basisLabel(step.basis),
          kind: step.kind === 'observation' ? 'observation' : 'inference',
        }))
    : [];

  return {
    state,
    weekStart: record.week_start || null,
    weekEnd: record.week_end || null,
    rangeLabel: weekRangeLabel(record.week_start, record.week_end),
    headline: typeof record.headline === 'string' ? record.headline : '',
    narrative: typeof record.narrative === 'string' ? record.narrative : '',
    sections,
    improving: cleanList(record.improving),
    attention: cleanList(record.attention),
    nextWeek,
    gaps: Array.isArray(record.evidence_gaps) ? record.evidence_gaps.filter((g) => typeof g === 'string') : [],
    topSessions: Array.isArray(record.top_sessions) ? record.top_sessions.slice(0, 3) : [],
    sample,
    source: record.source === 'llm_screened' ? 'llm_screened' : 'deterministic',
    generatedAt: record.generated_at || record.created_date || null,
    partial: record.sample?.week_partial === true,
  };
}

/** Short, honest sample statements shown with the synthesis. */
export function sampleChips(record) {
  const sample = record?.sample;
  if (!sample) return [];
  const chips = [];
  const hours = typeof sample.minutes === 'number' ? Math.round((sample.minutes / 60) * 10) / 10 : null;
  chips.push(
    `${sample.sessions ?? 0} session${sample.sessions === 1 ? '' : 's'}${hours ? `, ${hours}h` : ''}`,
  );
  if (sample.load) {
    const share = typeof sample.verified_load_share_pct === 'number' ? sample.verified_load_share_pct : null;
    chips.push(share === null || share >= 100 ? `${Math.round(sample.load)} load, measured` : `${Math.round(sample.load)} load, ${share}% measured`);
  }
  chips.push(
    sample.baseline_sufficient
      ? `${sample.baseline_weeks_with_data} of 4 weeks of baseline`
      : `Baseline withheld (${sample.baseline_weeks_with_data ?? 0} of 4 weeks)`,
  );
  chips.push(
    sample.recovery_days >= 3
      ? `Recovery on ${sample.recovery_days} of 7 days`
      : `Recovery on ${sample.recovery_days ?? 0} of 7 days`,
  );
  if (sample.plan_available) chips.push('Plan linked');
  if (sample.week_partial) chips.push(`Week in progress, day ${sample.days_elapsed ?? 0} of 7`);
  return chips;
}

export function timeAgoLabel(iso) {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const minutes = Math.round((Date.now() - then) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}