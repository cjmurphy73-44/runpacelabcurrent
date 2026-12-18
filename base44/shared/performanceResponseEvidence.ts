import {auditWorkoutProvenance} from './workoutProvenanceAudit.ts';

// Retrospective, within-athlete comparison. No fitted physiological parameters,
// prediction, causal attribution or recommendation. Each exposure precedes
// its outcome; missing training days are never assigned zero workload.
const DAY=86400000;
const sports=['running','cycling'] as const;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const day=(v:unknown)=>{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
 const t=Date.parse(v+'T00:00:00Z');
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===v?t:null;
};
const minutes=(w:any)=>finite(w?.duration_seconds)&&w.duration_seconds>0?w.duration_seconds/60:
 finite(w?.duration_minutes)?w.duration_minutes:null;
const median=(v:number[])=>{const s=[...v].sort((a,b)=>a-b);return (s[Math.floor((s.length-1)/2)]+s[Math.floor(s.length/2)])/2;};
const round=(n:number)=>Number(n.toFixed(2));

export function performanceResponseEvidence(workouts:unknown,recovery:unknown,referenceDate:string){
 const now=day(referenceDate);
 if(now===null||!Array.isArray(workouts))return {state:'unavailable' as const,reason:'missing_source'};
 const selected=workouts.filter(w=>{const d=day(w?.date);return d!==null&&d>=now-90*DAY&&d<now;});
 const audit=auditWorkoutProvenance(selected);
 if(audit.state!=='source_metadata_audit_only'||!audit.trustworthy_longitudinal_uniqueness||
    audit.counts.unknown_origin||new Set(selected.map(w=>w.id)).size!==selected.length)
  return {state:'unavailable' as const,reason:'recording_identity_uncertain'};
 const byDay=new Map<number,any[]>();
 for(const w of selected){const d=day(w.date)!;byDay.set(d,[...(byDay.get(d)??[]),w]);}
 // Recovery is optional context, not a prerequisite for independent performance.
 // Restrict to prior dates; do not use same-day measurements of unknown timing.
 const hrv=new Map<number,Set<number>>();
 if(Array.isArray(recovery))for(const r of recovery){
  const d=day(r?.date),v=r?.hrv;
  if(d===null||d<now-90*DAY||d>=now||!finite(v)||v<=0||v>500)continue;
  const set=hrv.get(d)??new Set<number>();set.add(v);hrv.set(d,set);
 }
 const results=sports.map(sport=>{
  const candidates=[...byDay].flatMap(([d,rows])=>{
   if(rows.length!==1||d<now-83*DAY)return [];
   const w=rows[0],m=minutes(w);
   if(w.sport!==sport||m===null||m<20||m>240||w.load_source!=='stream'||
     !finite(w.load_coverage_pct)||w.load_coverage_pct<80||w.load_coverage_pct>100||
     (sport==='cycling'&&(!finite(w.power_coverage_pct)||w.power_coverage_pct<80||w.power_coverage_pct>100))||
     !finite(w.avg_hr)||w.avg_hr<90||w.avg_hr>195)return [];
   const output=sport==='cycling'?w.avg_power:finite(w.distance_km)?w.distance_km*1000/(m*60):null;
   if(!finite(output)||(sport==='cycling'?(output<50||output>900):(output<1||output>8)))return [];
   // Require at least three recorded days in the preceding seven. Only use
   // single-sport windows, so a change in sport mix cannot drive the contrast.
   let total=0,observed=0;
   for(let t=d-7*DAY;t<d;t+=DAY){
    const prior=byDay.get(t);
    if(!prior)continue;
    if(prior.some(p=>p.sport!==sport||minutes(p)===null||minutes(p)!<=0||minutes(p)!>1440))return [];
    const sum=prior.reduce((n,p)=>n+minutes(p)!,0);
    if(sum>1440)return [];
    total+=sum;observed++;
   }
   if(observed<3)return [];
   const priorHrv=hrv.get(d-DAY);
   return [{d,minutes:m,hr:w.avg_hr,output,preceding_minutes:total,observed_days:observed,
     prior_hrv:priorHrv?.size===1?[...priorHrv][0]:null}];
  }).sort((a,b)=>a.d-b.d);
  const eligible=candidates.length;
  const possible=candidates.flatMap(a=>candidates.flatMap(b=>{
   const gap=Math.abs(a.minutes-b.minutes)/Math.max(a.minutes,b.minutes);
   const hrGap=Math.abs(a.hr-b.hr),dateGap=Math.abs(a.d-b.d)/DAY;
   // Same recorded training frequency, materially different duration, close HR
   // and elapsed duration. Nonoverlapping full exposure/outcome windows.
   return hrGap<=3&&gap<=0.1&&dateGap>=8&&dateGap<=42&&a.observed_days===b.observed_days&&
    b.preceding_minutes-a.preceding_minutes>=30&&b.preceding_minutes>=a.preceding_minutes*1.25?
    [{a,b,gap,hrGap,dateGap}]:[];
  })).sort((x,y)=>x.hrGap-y.hrGap||x.gap-y.gap||x.dateGap-y.dateGap||x.a.d-y.a.d||x.b.d-y.b.d);
  const used:number[]=[],pairs:typeof possible=[];
  for(const p of possible){
   if([p.a.d,p.b.d].some(d=>used.some(v=>Math.abs(d-v)<8*DAY)))continue;
   used.push(p.a.d,p.b.d);pairs.push(p);
  }
  const metric=sport==='running'?'recorded_speed_mps':'recorded_average_power_watts';
  const counts={sport,metric,eligible_outcomes:eligible,matched_pairs:pairs.length,required_pairs:4};
  if(pairs.length<4)return {...counts,state:'insufficient_matched_windows'};
  const changes=pairs.map(p=>100*(p.b.output/p.a.output-1));
  const hrvPairs=pairs.filter(p=>p.a.prior_hrv!==null&&p.b.prior_hrv!==null);
  return {...counts,state:'descriptive_only',
   lower_preceding_minutes:round(median(pairs.map(p=>p.a.preceding_minutes))),
   higher_preceding_minutes:round(median(pairs.map(p=>p.b.preceding_minutes))),
   lower_output:round(median(pairs.map(p=>p.a.output))),
   higher_output:round(median(pairs.map(p=>p.b.output))),
   paired_output_change_percent:{median:round(median(changes)),min:round(Math.min(...changes)),max:round(Math.max(...changes))},
   prior_day_hrv_context:hrvPairs.length>=4?{state:'descriptive_only',pairs:hrvPairs.length,
    lower_exposure_median:round(median(hrvPairs.map(p=>p.a.prior_hrv!))),
    higher_exposure_median:round(median(hrvPairs.map(p=>p.b.prior_hrv!)))}:
    {state:'insufficient_observations',pairs:hrvPairs.length}};
 });
 return {state:'observational_only' as const,window_days:90,exposure_window_days:7,results,
  exposure:'preceding_recorded_same_sport_minutes',causality:'not_established',fitness_change:'not_established',
  limits:['Recorded duration is not intensity. Missing workouts are not verified rest.',
   'HR coverage is ingestion-reported metadata; cycling power comparisons require independently recorded power-channel coverage, but original archive readback remains a separate verification.',
   'Terrain, weather, device protocols, training intensity and other confounders remain uncontrolled.',
   'Recovery context is descriptive, not a covariate-adjusted model. No optimal dose, forecast or training prescription established.']};
}