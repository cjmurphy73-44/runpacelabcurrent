// Shared, read-only schedule presentation. No absent session is interpreted as
// prescribed rest, and no load is invented from planned duration or zones.
export const terminalSessionStatuses = new Set(["completed","partial","excess","skipped"]);
const exactDay = value => typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
const safeMinutes=value=>typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=1440?value:null;
export function summarizeScheduleWeek(schedule,days){
 if(!Array.isArray(days)||days.length!==7||days.some(d=>!exactDay(d))||
    new Set(days).size!==7||!schedule||typeof schedule!=="object")
    return {state:"unavailable",days:[]};
 if(!schedule.plan)return {state:"no_plan",days:days.map(date=>({date,state:"no_plan",sessions:[]}))};
 if(!Array.isArray(schedule.sessions)||schedule.sessions.length>50||
    schedule.sessions.some(s=>!s||typeof s.id!=="string"||!s.id||
      !exactDay(s.date))||
    new Set(schedule.sessions.map(s=>s.id)).size!==schedule.sessions.length)
    return {state:"unavailable",days:[]};
 const entries=days.map(date=>{
   const sessions=schedule.sessions.filter(s=>s.date===date);
   const explicitRest=sessions.length>0&&sessions.every(s=>String(s.sport||"").toLowerCase()==="rest"||
     String(s.session_type||"").toLowerCase()==="rest");
   const done=sessions.filter(s=>terminalSessionStatuses.has(s.status));
   const duration=sessions.reduce((sum,s)=>sum+(safeMinutes(s.prescribed_duration_minutes)??0),0);
   return {date,sessions,state:!sessions.length?"not_scheduled":explicitRest?"planned_rest":
     done.length===sessions.length?"all_resolved":done.length?"partially_resolved":"scheduled",
     resolved:done.length,plannedMinutes:duration};
 });
 return {state:"available",days:entries,
   sessionCount:entries.reduce((sum,day)=>sum+day.sessions.length,0),
   resolvedCount:entries.reduce((sum,day)=>sum+day.resolved,0),
   plannedMinutes:entries.reduce((sum,day)=>sum+day.plannedMinutes,0)};
}
