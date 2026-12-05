import {base44} from "@/api/base44Client";

const isDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&
 Number.isFinite(Date.parse(s+"T00:00:00Z"))&&
 new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;

// One active plan is authoritative. Never silently classify an incomplete
// page, a failed linked recording or a foreign row as rest/no active plan.
export async function loadActiveSchedule(athleteId,start,end) {
 if(typeof athleteId!=="string"||!athleteId||!isDate(start)||!isDate(end)||start>end)
   throw Error("invalid_schedule_request");
 const plans=await base44.entities.TrainingPlan.filter({
   athlete_id:athleteId,status:"active",
 },"-created_date",2);
 if(!Array.isArray(plans)||plans.length>1||
    plans.some(p=>!p||!p.id||p.athlete_id!==athleteId||p.status!=="active"))
   throw Error("active_plan_unverified");
 const plan=plans[0]||null;
 if(!plan)return {plan:null,sessions:[],workoutBySession:{}};
 const sessions=await base44.entities.TrainingPlanSession.filter({
   athlete_id:athleteId,training_plan_id:plan.id,date:{$gte:start,$lte:end},
 },"date",51);
 if(!Array.isArray(sessions)||sessions.length>50||sessions.some(s=>
   !s||typeof s.id!=="string"||!s.id||s.athlete_id!==athleteId||
   s.training_plan_id!==plan.id||!isDate(s.date)||s.date<start||s.date>end)||
   new Set(sessions.map(s=>s.id)).size!==sessions.length)
   throw Error("active_plan_sessions_unverified");
 const completedIds=sessions.filter(s=>["completed","partial","excess"].includes(s.status))
   .map(s=>s.id);
 const workouts=completedIds.length?await base44.entities.WorkoutSession.filter({
   athlete_id:athleteId,training_plan_session_id:{$in:completedIds},
 },"-date",51,0,["id","athlete_id","training_plan_session_id","duration_minutes","duration_seconds"]):[];
 if(!Array.isArray(workouts)||workouts.length>50||workouts.some(w=>
   !w||typeof w.id!=="string"||!w.id||w.athlete_id!==athleteId||
   !completedIds.includes(w.training_plan_session_id)))
   throw Error("linked_workout_history_unverified");
 const workoutBySession={},actualBySession={};
 for(const sessionId of completedIds){
   const matches=workouts.filter(w=>w.training_plan_session_id===sessionId);
   // A unique linked recording is required; do not select an arbitrary duplicate.
   if(matches.length!==1)continue;
   const w=matches[0];
   workoutBySession[sessionId]=w.id;
   const minutes=typeof w.duration_seconds==="number"&&Number.isFinite(w.duration_seconds)&&w.duration_seconds>0
     ?w.duration_seconds/60:w.duration_minutes;
   if(typeof minutes==="number"&&Number.isFinite(minutes)&&minutes>0&&minutes<=10080)
     actualBySession[sessionId]=minutes;
 }
 return {plan,sessions,workoutBySession,actualBySession};
}
