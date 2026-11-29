// Conservative, evidence-only observations. No diagnoses, treatment advice,
// training clearance, arbitrary stress multipliers or population claims.
const finite = x => typeof x === "number" && Number.isFinite(x);
const parseDate = v => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const ms=Date.parse(v+"T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10)===v ? ms:null;
};
const DAY=86400000;
const mean = a => a.length ? a.reduce((x,y)=>x+y,0)/a.length : null;
const readings = (rows,key) => rows.map(r=>r[key]).filter(v=>finite(v)&&v>0);
export function computePhenotypeInsights(dailyMetrics, biometricTelemetry, options = {}) {
  const metrics=Array.isArray(dailyMetrics)?dailyMetrics:[];
  const telemetry=Array.isArray(biometricTelemetry)?biometricTelemetry:[];
  if (!metrics.length) return [];
  // Dates are the join key. Array order, count, and missing metrics cannot
  // substitute for seven measured calendar days or a training baseline.
  const today=options.now instanceof Date ? options.now : new Date();
  if(!Number.isFinite(today.getTime())) return [];
  const todayMs=Date.UTC(today.getFullYear(),today.getMonth(),today.getDate());
  const age=v=>{const t=parseDate(v);return t===null?Infinity:Math.round((todayMs-t)/DAY);};
  const byDate=new Map(telemetry.filter(r=>r&&parseDate(r.date)!==null).map(r=>[r.date,r]));
  const ordered=metrics.filter(r=>r&&age(r.date)>=0&&age(r.date)<14)
    .sort((a,b)=>parseDate(b.date)-parseDate(a.date));
  const recent=ordered.filter(r=>age(r.date)<7),prior=ordered.filter(r=>age(r.date)>=7);
  const hrvRecent=readings(recent.map(m=>({hrv:finite(m.hrv)&&m.hrv>0?m.hrv:byDate.get(m.date)?.hrv_ms})),"hrv");
  const hrvPrior=readings(prior.map(m=>({hrv:finite(m.hrv)&&m.hrv>0?m.hrv:byDate.get(m.date)?.hrv_ms})),"hrv");
  const rhrRecent=readings(recent,"resting_hr"),rhrPrior=readings(prior,"resting_hr");
  // Need three actual readings in each independent window for both channels.
  if (hrvRecent.length<3 || hrvPrior.length<3 || rhrRecent.length<3 || rhrPrior.length<3)
    return [];
  const hNow=mean(hrvRecent),hPrev=mean(hrvPrior),rNow=mean(rhrRecent),rPrev=mean(rhrPrior);
  const hrvChange=(hNow/hPrev-1)*100;
  const rhrChange=rNow-rPrev;
  if(hrvChange<=-8 && rhrChange>=3)
    return [{type:"paired_recovery_observation",severity:"warning",
      title:"Recovery readings changed",
      narrative:`Among recorded readings, average HRV changed from ${hPrev.toFixed(0)} to ${hNow.toFixed(0)} ms and resting HR from ${rPrev.toFixed(0)} to ${rNow.toFixed(0)} bpm across consecutive seven-day windows. These measurements alone cannot diagnose fatigue, determine its cause, or establish whether training should change. Consider device consistency and your current injury/recovery context.`}];
  return [];
}
