// Pure presentation over the authenticated, schema-verified observational
// athlete evidence contract. No inference of fitness, recovery or ability.
const SPORT_LABELS={running:"Running",cycling:"Cycling",swimming:"Swimming",other:"Other"};
export function summarizeAthleteProgress(evidence){
 const timeline=evidence?.multisportTimeline;
 if(evidence?.state!=="available"||!Array.isArray(timeline?.weeks)||timeline.weeks.length!==8)
   return {state:"unavailable"};
 const recent=timeline.weeks.filter(w=>Number.isInteger(w.age)&&w.age>=0&&w.age<4);
 const prior=timeline.weeks.filter(w=>Number.isInteger(w.age)&&w.age>=4&&w.age<8);
 if(recent.length!==4||prior.length!==4)return {state:"unavailable"};
 const sum=(items,sport,field)=>items.reduce((total,w)=>total+(w[sport]?.[field]??0),0);
 const recordedDays=sum(recent,"all","days");
 const recordedWeeks=recent.filter(w=>w.all.sessions>0).length;
 const sessions=sum(recent,"all","sessions");
 const recentMinutes=sum(recent,"all","minutes");
 const priorMinutes=sum(prior,"all","minutes");
 const sports=["running","cycling","swimming","other"].map(sport=>({
   sport,label:SPORT_LABELS[sport],minutes:Math.round(sum(recent,sport,"minutes")),
   sessions:sum(recent,sport,"sessions"),
 })).filter(s=>s.sessions>0).sort((a,b)=>b.minutes-a.minutes);
 const exclusions=timeline.exclusions;
 const affected=Boolean(evidence.historyIncomplete||
   evidence.sourceQuality!=="metadata_only"||
   !exclusions||Object.values(exclusions).some(v=>v>0));
 const priorDays=sum(prior,"all","days");
 const comparisonAllowed=!affected&&recordedWeeks>=3&&prior.filter(w=>w.all.sessions>0).length>=3&&
   recordedDays>=6&&priorDays>=6&&priorMinutes>0;
 const volumeComparison=comparisonAllowed?
   {state:"descriptive",changePercent:Math.round((recentMinutes/priorMinutes-1)*100),
     recentMinutes:Math.round(recentMinutes),priorMinutes:Math.round(priorMinutes)}:
   {state:"withheld",reason:affected?"Recording identities or history are incomplete.":
     "More recorded weeks and days are needed for a reliable comparison."};
 const matched=Array.isArray(evidence.sportComparisons)?evidence.sportComparisons.slice(0,3).map(row=>{
   const swim=row.sport==="swimming";
   const metric=swim?"sec/100 m":row.sport==="cycling"?"W":"km/h";
   const format=n=>swim||row.sport==="cycling"?n.toFixed(1):(n*3.6).toFixed(1);
   return {sport:row.sport,label:SPORT_LABELS[row.sport],unit:metric,
     older:format(row.older),recent:format(row.recent),
     description:swim?"Recorded swim pace; lower means faster":"Matched-effort summary, not controlled conditions",
     quality:row.quality};
 }):[];
 return {state:"available",sessions,recordedDays,recordedWeeks,minutes:Math.round(recentMinutes),
   sports,matched,volumeComparison,historyAffected:affected};
}
