// Derive bounded observations from the authoritative multisport timeline.
// Never infer why activity changed, or classify missing days as rest.
const GROUPS=['running','cycling','swimming','other'] as const;
const round=(n:number)=>Math.round(n*10)/10;
export function athleteTrainingPatterns(timeline:any,provenance:any){
 if(timeline?.state!=='observational_only'||!Array.isArray(timeline.weeks)||timeline.weeks.length!==8||
    timeline.weeks.some((w:any,i:number)=>w?.weeks_ago!==i))
  return {state:'unavailable' as const};
 const exclusions=timeline.exclusions;
 const trustworthy=provenance?.state==='source_metadata_audit_only'&&
  provenance.trustworthy_longitudinal_uniqueness===true&&exclusions&&
  Object.values(exclusions).every(v=>v===0);
 const groups=['all',...GROUPS];
 if(timeline.weeks.some((w:any)=>groups.some(g=>{
  const b=w[g];return !b||!Number.isFinite(b.recorded_minutes)||b.recorded_minutes<0||
   !Number.isInteger(b.sessions)||b.sessions<0||!Number.isInteger(b.observed_days)||b.observed_days<0||b.observed_days>7;
 })))return {state:'unavailable' as const};
 const summarize=(weeks:any[],g:string)=>({
  minutes:round(weeks.reduce((n,w)=>n+w[g].recorded_minutes,0)),
  days:weeks.reduce((n,w)=>n+w[g].observed_days,0),
  weeks:weeks.filter(w=>w[g].sessions>0).length,
 });
 const recent=timeline.weeks.slice(0,4),prior=timeline.weeks.slice(4);
 const a=summarize(recent,'all'),b=summarize(prior,'all');
 const enough=Boolean(trustworthy&&a.days>=6&&b.days>=6&&a.weeks>=3&&b.weeks>=3&&a.minutes>0&&b.minutes>0);
 const sports=GROUPS.map(sport=>{
  const current=summarize(recent,sport),previous=summarize(prior,sport);
  return {sport,recent_minutes:current.minutes,prior_minutes:previous.minutes,
   recent_observed_days:current.days,prior_observed_days:previous.days,
   recent_share_percent:a.minutes>0?round(current.minutes/a.minutes*100):null,
   prior_share_percent:b.minutes>0?round(previous.minutes/b.minutes*100):null,
   observation:!enough?'insufficient_evidence':current.days===0&&previous.days>=6&&previous.weeks>=3?
    'no_recent_saved_sessions_after_observed_pattern':current.days>=6&&current.weeks>=3&&previous.days>=6&&previous.weeks>=3?
    'comparable_recorded_frequency': 'limited_sport_observations'};
 });
 const changed=sports.filter(s=>s.observation==='comparable_recorded_frequency');
 const changes=changed.map(s=>({sport:s.sport,share_change_percentage_points:round(s.recent_share_percent!-s.prior_share_percent!)}));
 return {state:'observational_only' as const,comparison_state:enough?'descriptive_only':'insufficient_evidence',
  recent_four_weeks:a,prior_four_weeks:b,sports,
  comparable_sport_mix_changes:changes,
  // Neither an absence nor a change in sport mix establishes substitution.
  training_interruption_reason:'not_established',fitness_change:'not_established',
  limits:['Saved workout patterns only; source metadata is not proof of complete device synchronization.',
   'Unobserved days are unknown. Sport mix changes do not establish cross-training intent, injury or recovery.']};
}
