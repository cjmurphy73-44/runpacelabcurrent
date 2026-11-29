// Server-side freshness gate. A score cannot be called current when its
// recovery observations are from an earlier week or have an invalid date.
// Calendar-day ages are deliberately UTC, matching saved DailyMetrics dates.
// 1 previous UTC day is tolerated for device sync/timezone boundaries.
const DAY = 86_400_000;
const utcDay = (value:unknown):number|null => {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:$|T)/.exec(value);
  if (!m) return null;
  const t = Date.parse(m[1]+'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0,10)===m[1] ? t:null;
};
export function selectRecoveryEvidence(rows:unknown, todayDate:string) {
  const today = utcDay(todayDate);
  if (!Array.isArray(rows) || today===null) {
    return {state:'unavailable' as const, reason:'invalid_source_or_date',
      observed_on:null, age_days:null, latest:null, history:[]};
  }
  const dated = rows.filter(row => row && typeof row === 'object' &&
      utcDay(row.date)!==null && utcDay(row.date)!<=today &&
      utcDay(row.date)!>=today-14*DAY)
    .sort((a,b)=>utcDay(b.date)!-utcDay(a.date)!);
  const newest=dated[0]??null;
  if (!newest) return {state:'missing' as const, observed_on:null,
    age_days:null,latest:null,history:dated};
  const t=utcDay(newest.date)!;
  const age=(today-t)/DAY;
  return {state:age<=1?'recent' as const:'stale' as const,
    observed_on:new Date(t).toISOString().slice(0,10),age_days:age,
    latest:age<=1?newest:null,history:dated};
}
