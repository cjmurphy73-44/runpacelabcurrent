// Independent channel comparisons using non-overlapping calendar windows.
// Descriptive only: no diagnosis, readiness score or causal attribution.
const DAY=86400000;
const fields=['hrv','resting_hr','sleep_duration_hours'] as const;
const median=(values:number[])=>{
 const sorted=[...values].sort((a,b)=>a-b);
 return (sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2;
};
const round=(n:number)=>Number(n.toFixed(2));
export function recoveryPatternEvidence(rows:unknown,date:string){
 const now=Date.parse(date+'T00:00:00Z');
 if(!Array.isArray(rows)||!Number.isFinite(now)||new Date(now).toISOString().slice(0,10)!==date)
  return {state:'unavailable' as const};
 const channels=Object.fromEntries(fields.map(field=>{
  const days=new Map<number,Set<number>>();
  for(const row of rows){
   const day=typeof row?.date==='string'?Date.parse(row.date+'T00:00:00Z'):NaN;
   if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==row.date)continue;
   const age=(now-day)/DAY;
   if(age<0||age>34)continue;
   const v=row[field];
   if(typeof v!=='number'||!Number.isFinite(v)||
    !(field==='hrv'?v>0&&v<=500:field==='resting_hr'?v>=25&&v<=180:v>0&&v<=24))continue;
   const readings=days.get(age)??new Set<number>();readings.add(v);days.set(age,readings);
  }
  const usable=(lo:number,hi:number)=>[...days.entries()].filter(([age,v])=>age>=lo&&age<=hi&&v.size===1).map(([,v])=>[...v][0]);
  const recent=usable(0,6),baseline=usable(7,34);
  const counts={recent_days:recent.length,baseline_days:baseline.length,conflicting_days:[...days.values()].filter(v=>v.size>1).length};
  if(recent.length<4||baseline.length<14)return [field,{state:'insufficient_observations',...counts}];
  const b=median(baseline),r=median(recent);
  const mad=median(baseline.map(v=>Math.abs(v-b)));
  const threshold=Math.max(2*1.4826*mad,field==='sleep_duration_hours'?0.5:2);
  return [field,{state:'descriptive_only',...counts,recent_median:round(r),baseline_median:round(b),
   difference:round(r-b),direction:Math.abs(r-b)<threshold?'within_usual_variation':r>b?'above_prior_baseline':'below_prior_baseline'}];
 }));
 return {state:'observational_only' as const,recent_window_days:7,baseline_window_days:28,channels,
  limits:['Calendar-window observations, not a readiness assessment or causal training response.','Measurement protocols and devices may differ; missing and conflicting days are excluded.']};
}
