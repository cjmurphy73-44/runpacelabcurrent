import {auditWorkoutProvenance} from './workoutProvenanceAudit.ts';

// Exploratory within-athlete association, not a fitted physiological response.
// Compare next-calendar-day changes after shorter vs longer recorded training days.
const DAY=86400000;
const fields=['hrv','resting_hr','sleep_duration_hours'] as const;
const validDay=(v:unknown)=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
 const t=Date.parse(v+'T00:00:00Z');
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===v?t:null;
};
const median=(values:number[])=>{
 const s=[...values].sort((a,b)=>a-b);
 return (s[Math.floor((s.length-1)/2)]+s[Math.floor(s.length/2)])/2;
};
const round=(n:number)=>Number(n.toFixed(2));
export function trainingRecoveryAssociation(workouts:unknown,recovery:unknown,referenceDate:string){
 const now=validDay(referenceDate);
 if(now===null||!Array.isArray(workouts)||!Array.isArray(recovery))
  return {state:'unavailable' as const,reason:'missing_source'};
 const selected=workouts.filter(w=>{
  const d=validDay(w?.date);return d!==null&&d>=now-56*DAY&&d<now;
 });
 const provenance=auditWorkoutProvenance(selected);
 if(provenance.state!=='source_metadata_audit_only'||!provenance.trustworthy_longitudinal_uniqueness||
    provenance.counts.unknown_origin>0||new Set(selected.map(w=>w.id)).size!==selected.length)
  return {state:'unavailable' as const,reason:'recording_identity_uncertain'};
 const daily=new Map<number,number>(),invalid=new Set<number>();
 for(const w of selected){
  const d=validDay(w.date)!;
  const minutes=typeof w.duration_seconds==='number'&&w.duration_seconds>0?w.duration_seconds/60:w.duration_minutes;
  if(typeof minutes!=='number'||!Number.isFinite(minutes)||minutes<=0||minutes>1440){invalid.add(d);continue;}
  daily.set(d,(daily.get(d)??0)+minutes);
 }
 const days=[...daily].filter(([d,m])=>!invalid.has(d)&&m<=1440).sort((a,b)=>a[0]-b[0]);
 const channels=Object.fromEntries(fields.map(field=>{
  const values=new Map<number,Set<number>>();
  for(const row of recovery){
   const d=validDay(row?.date),v=row?.[field];
   if(d===null||d<now-56*DAY||d>now||typeof v!=='number'||!Number.isFinite(v)||
      !(field==='hrv'?v>0&&v<=500:field==='resting_hr'?v>=25&&v<=180:v>0&&v<=24))continue;
   const set=values.get(d)??new Set<number>();set.add(v);values.set(d,set);
  }
  const pairs=days.flatMap(([d,minutes])=>{
   const before=values.get(d),after=values.get(d+DAY);
   return before?.size===1&&after?.size===1?[{d,minutes,delta:[...after][0]-[...before][0]}]:[];
  });
  // Use non-overlapping pairs to avoid counting one reading as two outcomes.
  const independent:typeof pairs=[];
  for(const p of pairs)if(!independent.length||p.d>independent[independent.length-1].d+DAY)independent.push(p);
  if(independent.length<12)return [field,{state:'insufficient_observations',paired_days:independent.length}];
  const cut=median(independent.map(p=>p.minutes));
  const shorter=independent.filter(p=>p.minutes<cut),longer=independent.filter(p=>p.minutes>cut);
  const counts={paired_days:independent.length,shorter_days:shorter.length,longer_days:longer.length};
  if(shorter.length<6||longer.length<6||median(longer.map(p=>p.minutes))-median(shorter.map(p=>p.minutes))<15)
   return [field,{state:'insufficient_workload_contrast',...counts}];
  const lo=median(shorter.map(p=>p.delta)),hi=median(longer.map(p=>p.delta));
  return [field,{state:'descriptive_only',...counts,shorter_median_minutes:round(median(shorter.map(p=>p.minutes))),
   longer_median_minutes:round(median(longer.map(p=>p.minutes))),
   shorter_median_change:round(lo),longer_median_change:round(hi),difference:round(hi-lo)}];
 }));
 return {state:'observational_only' as const,window_days:56,channels,
  exposure:'recorded_training_duration_not_intensity',outcome:'next_calendar_day_minus_training_day_measurement',
  causality:'not_established',limits:['Blank workout days are not used as rest controls.',
   'Measurement times, device protocols, intensity, sport mix and other influences are not controlled.',
   'Exploratory descriptive differences are not evidence of adaptation, readiness or an optimal training dose.']};
}
