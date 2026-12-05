import {auditWorkoutProvenance} from './workoutProvenanceAudit.ts';

// Exploratory matched days, not a causal dose-response fit. Only one saved
// session per training day; no imputed rest, no mixed sport or load units.
const DAY=86400000;
const sports=['running','cycling','walking'] as const;
const fields=['hrv','resting_hr','sleep_duration_hours'] as const;
const day=(v:unknown)=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
 const t=Date.parse(v+'T00:00:00Z');
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===v?t:null;
};
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const median=(v:number[])=>{const s=[...v].sort((a,b)=>a-b);return (s[Math.floor((s.length-1)/2)]+s[Math.floor(s.length/2)])/2;};
const round=(n:number)=>Number(n.toFixed(2));
export function matchedIntensityRecovery(workouts:unknown,recovery:unknown,referenceDate:string){
 const now=day(referenceDate);
 if(now===null||!Array.isArray(workouts)||!Array.isArray(recovery))return {state:'unavailable' as const,reason:'missing_source'};
 // Exclude current day (which may be incomplete) as an outcome too.
 const selected=workouts.filter(w=>{const d=day(w?.date);return d!==null&&d>=now-84*DAY&&d<now;});
 const audit=auditWorkoutProvenance(selected);
 if(audit.state!=='source_metadata_audit_only'||!audit.trustworthy_longitudinal_uniqueness||
    audit.counts.unknown_origin||new Set(selected.map(w=>w.id)).size!==selected.length)
  return {state:'unavailable' as const,reason:'recording_identity_uncertain'};
 const byDay=new Map<number,any[]>();
 for(const w of selected){const d=day(w.date)!;byDay.set(d,[...(byDay.get(d)??[]),w]);}
 const candidates=[...byDay].flatMap(([d,rows])=>{
  if(rows.length!==1||d+DAY>=now||byDay.has(d+DAY))return [];
  const w=rows[0];
  const minutes=finite(w.duration_seconds)&&w.duration_seconds>0?w.duration_seconds/60:w.duration_minutes;
  if(!sports.includes(w.sport)||!finite(minutes)||minutes<20||minutes>240||
     w.load_source!=='stream'||!finite(w.load_coverage_pct)||w.load_coverage_pct<80||w.load_coverage_pct>100||
     !finite(w.avg_hr)||w.avg_hr<60||w.avg_hr>220)return [];
  return [{d,sport:w.sport,minutes,hr:w.avg_hr}];
 }).sort((a,b)=>a.d-b.d);
 const results=sports.map(sport=>{
  const cohort=candidates.filter(w=>w.sport===sport);
  const channels=Object.fromEntries(fields.map(field=>{
   const values=new Map<number,Set<number>>();
   for(const r of recovery){
    const d=day(r?.date),v=r?.[field];
    if(d===null||d<now-84*DAY||d>=now||!finite(v)||
      !(field==='hrv'?v>0&&v<=500:field==='resting_hr'?v>=25&&v<=180:v>0&&v<=24))continue;
    const set=values.get(d)??new Set<number>();set.add(v);values.set(d,set);
   }
   const eligible=cohort.flatMap(w=>{
    const a=values.get(w.d),b=values.get(w.d+DAY);
    return a?.size===1&&b?.size===1?[{...w,delta:[...b][0]-[...a][0]}]:[];
   });
   // Match contrasting recorded mean HR at similar duration, close in time.
   // Anchor ordering is independent of the recovery outcome.
   const possible=eligible.flatMap(a=>eligible.flatMap(b=>{
    const gap=Math.abs(a.minutes-b.minutes)/Math.max(a.minutes,b.minutes);
    const dateGap=Math.abs(a.d-b.d)/DAY;
    return b.hr-a.hr>=10&&gap<=0.1&&dateGap>=2&&dateGap<=28?
      [{a,b,gap,dateGap}]:[];
   })).sort((x,y)=>x.gap-y.gap||x.dateGap-y.dateGap||x.a.d-y.a.d||x.b.d-y.b.d);
   const used=new Set<number>(),pairs:typeof possible=[];
   for(const p of possible){
    const dates=[p.a.d,p.a.d+DAY,p.b.d,p.b.d+DAY];
    if(dates.some(d=>used.has(d)))continue;
    dates.forEach(d=>used.add(d));pairs.push(p);
   }
   if(pairs.length<6)return [field,{state:'insufficient_matched_days',eligible_days:eligible.length,matched_pairs:pairs.length,required_pairs:6}];
   const changes=pairs.map(p=>p.b.delta-p.a.delta);
   return [field,{state:'descriptive_only',eligible_days:eligible.length,matched_pairs:pairs.length,
    lower_hr_median_bpm:round(median(pairs.map(p=>p.a.hr))),higher_hr_median_bpm:round(median(pairs.map(p=>p.b.hr))),
    lower_hr_median_minutes:round(median(pairs.map(p=>p.a.minutes))),higher_hr_median_minutes:round(median(pairs.map(p=>p.b.minutes))),
    paired_median_difference:round(median(changes)),paired_min_difference:round(Math.min(...changes)),paired_max_difference:round(Math.max(...changes))}];
  }));
  return {sport,channels};
 });
 return {state:'observational_only' as const,window_days:84,results,exposure:'recorded_average_heart_rate_at_similar_duration',
  causality:'not_established',limits:['Average HR is not a direct intensity prescription or calibrated workload.',
   'Single saved-session days only; no saved workout on the outcome day is not confirmed rest.',
   'Measurement timing, device protocols, terrain, environment and other activity remain uncontrolled.',
   'Ingestion-reported HR coverage does not prove archive readback. No readiness, adaptation or optimal dose inferred.']};
}
