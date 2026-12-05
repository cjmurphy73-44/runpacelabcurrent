// Read-only, deterministic explanation of the same owner-scoped weekly evidence
// used by the chart. Never converts training volume into a fitness, injury,
// readiness or prescription claim. No AI call or private-health context.
const GROUPS=["running","cycling","swimming","other"];
const LABELS={running:"Running",cycling:"Cycling",swimming:"Swimming",other:"Other training"};
const total=(rows,key)=>
  Math.round(rows.reduce((n,row)=>n+(row?.[key]?.minutes||0),0)*10)/10;
export function describeRecordedTraining(evidence){
 const t=evidence?.multisportTimeline;
 if(evidence?.state!=="available"||!t||!Array.isArray(t.weeks)||t.weeks.length!==8)
  return {state:"unavailable",notes:[],trend:null};
 const newer=t.weeks.filter(w=>Number.isInteger(w.age)&&w.age>=0&&w.age<4);
 const earlier=t.weeks.filter(w=>Number.isInteger(w.age)&&w.age>=4&&w.age<8);
 if(newer.length!==4||earlier.length!==4)return {state:"unavailable",notes:[],trend:null};
 const recentMinutes=total(newer,"all");
 const priorMinutes=total(earlier,"all");
 const recentSessions=newer.reduce((n,w)=>n+w.all.sessions,0);
 const recentDays=newer.reduce((n,w)=>n+w.all.days,0);
 const priorDays=earlier.reduce((n,w)=>n+w.all.days,0);
 const exclusion=t.exclusions;
 const uncertain=!exclusion||Object.values(exclusion).some(v=>v>0)||
   evidence.sourceQuality!=="metadata_only"||evidence.historyIncomplete===true;
 const notes=[];
 const focus=GROUPS.map(sport=>({sport,minutes:total(newer,sport)}))
   .sort((a,b)=>b.minutes-a.minutes||GROUPS.indexOf(a.sport)-GROUPS.indexOf(b.sport))[0];
 if(recentSessions>0&&focus?.minutes>0&&recentMinutes>0){
  notes.push({
   title:"Most recorded time: "+LABELS[focus.sport],
   description:`${Math.round(focus.minutes/recentMinutes*100)}% of your saved training minutes in the most recent four weeks. This is a description of recorded activity, not a training-balance target.`,
   kind:"sport_mix",
  });
 }else{
  notes.push({
   title:"No sessions recorded in the recent four-week window",
   description:"Your saved history does not confirm whether you trained or rested. Check your device connections and workout history.",
   kind:"missing_recent",
  });
 }
 const enough=newer.filter(w=>w.all.sessions>0).length>=3 &&
   earlier.filter(w=>w.all.sessions>0).length>=3 && recentDays>=6 &&
   priorDays>=6 && priorMinutes>0 && !uncertain;
 let trend=null;
 if(enough){
  const change=Math.round((recentMinutes/priorMinutes-1)*100);
  const descriptor=Math.abs(change)<5?"similar":
    change>0?"higher":"lower";
  trend={change,priorMinutes,recentMinutes,descriptor};
  notes.push({
   title:`Recorded volume ${descriptor} than the previous four weeks`,
   description:`${Math.round(recentMinutes)} versus ${Math.round(priorMinutes)} saved minutes (${change>0?"+":""}${change}%). Missing workouts and different sports may affect this comparison. It does not establish a fitness change.`,
   kind:"volume_comparison",
  });
 }else{
  notes.push({
   title:uncertain?"Recording coverage needs attention":"More comparable history needed",
   description:uncertain
     ?"Some recording identities or session data need checking before we compare training periods. Your existing workouts remain available."
     :"A reliable four-week comparison needs sessions on at least six recorded days across three weeks in both periods. Missing days are not assumed to be rest.",
   kind:"quality",
  });
 }
 return {state:"available",notes,trend,recordedMinutes:recentMinutes,recordedSessions:recentSessions,
  source:"saved_workouts_only", automaticPlanChanges:false};
}
