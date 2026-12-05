// Validate a calendar-day scoped result instead of treating a partial page or
// failed request as an empty week. This is a read-only client side boundary.
// Owner checks are defensive; Base44 RLS must independently enforce ownership.
const PAGE=250;
const LIMIT=1000;
const day=(s)=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&
  Number.isFinite(Date.parse(s+"T00:00:00Z"))&&
  new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;

export async function readCalendarRows(entity,query,athleteId,range,{maxRows=LIMIT,fields}={}) {
 if(!entity?.filter||typeof athleteId!=="string"||!athleteId||
    !day(range?.$gte)||!day(range?.$lte)||range.$gte>range.$lte||
    !Number.isInteger(maxRows)||maxRows<250||maxRows%PAGE!==0)
   throw new Error("invalid_calendar_request");
 const rows=[],ids=new Set();
 for(let offset=0;offset<maxRows;offset+=PAGE){
   const page=await entity.filter({...query,athlete_id:athleteId,date:range},
     "date",PAGE,offset,fields);
   if(!Array.isArray(page)||page.length>PAGE)throw new Error("calendar_page_unavailable");
   for(const item of page){
     if(!item||typeof item.id!=="string"||!item.id||ids.has(item.id)||
        item.athlete_id!==athleteId||!day(item.date)||
        item.date<range.$gte||item.date>range.$lte)throw new Error("calendar_unverified_row");
     ids.add(item.id);
     rows.push(item);
   }
   if(page.length<PAGE)return rows;
 }
 throw new Error("calendar_history_exceeds_limit");
}

function duration(value){
 return typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=1440
   ?value:null;
}
function minuteSum(rows,key){
 let minutes=0;
 for(const row of rows){
   let n=duration(row[key]);
   if(key==="prescribed_duration_minutes"&&n===null&&row.session_type==="rest") n=0;
   if(key==="duration_minutes"&&n===null &&
      typeof row.duration_seconds==="number"&&Number.isFinite(row.duration_seconds)&&
      row.duration_seconds>=0&&row.duration_seconds<=86400)
     n=row.duration_seconds/60;
   if(n===null)throw new Error("calendar_invalid_duration");
   minutes+=n;
 }
 return Math.round(minutes);
}
export async function loadWeeklyVolumeSnapshot(entities,athleteId,start,end){
 if(!entities?.TrainingPlan?.filter||!entities?.WorkoutSession?.filter||
    !entities?.TrainingPlanSession?.filter||!day(start)||!day(end))
   throw new Error("weekly_source_unavailable");
 const range={$gte:start,$lte:end};
 const [plans,workouts]=await Promise.all([
   entities.TrainingPlan.filter({athlete_id:athleteId,status:"active"},"-created_date",2),
   readCalendarRows(entities.WorkoutSession,{},athleteId,range,
     {fields:["id","athlete_id","date","duration_minutes","duration_seconds"]}),
 ]);
 if(!Array.isArray(plans)||plans.length>1 ||
    plans.some(p=>!p||!p.id||p.athlete_id!==athleteId||p.status!=="active"))
   throw new Error("weekly_active_plan_unverified");
 const active=plans[0]||null;
 const planned=active?await readCalendarRows(entities.TrainingPlanSession,
   {training_plan_id:active.id},athleteId,range,
   {fields:["id","athlete_id","date","training_plan_id","prescribed_duration_minutes","session_type"]}):[];
 if(planned.some(p=>p.training_plan_id!==active.id))
   throw new Error("weekly_foreign_plan_session");
 return {state:"available",date_range:{start,end},
  active_plan_id:active?.id||null,planned_minutes:minuteSum(planned,"prescribed_duration_minutes"),
  recorded_minutes:minuteSum(workouts,"duration_minutes"),
  observed_workouts:workouts.length,
  completeness:"verified_saved_workouts_only",
  caveat:"Missing recorded workouts do not prove rest; planned minutes are not completed minutes."};
}
