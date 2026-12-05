import {compareMatchedEffort} from "../../base44/shared/efficiencyComparisons.ts";

const day=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&
 Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;

export async function loadWorkoutComparableHistory(entity,workout){
 if(!entity?.filter||!workout?.id||!workout?.athlete_id||!day(workout.date))
   return {state:"unavailable",reason:"invalid_reference"};
 if(!["running","walking","cycling"].includes(workout.sport))
   return {state:"not_comparable",reason:"sport_not_supported"};
 const earliest=new Date(Date.parse(workout.date+"T00:00:00Z")-56*86400000).toISOString().slice(0,10);
 const raw=await entity.filter({athlete_id:workout.athlete_id,sport:workout.sport,
  date:{$gte:earliest,$lte:workout.date}},"-date",121,0,
  ["id","athlete_id","date","sport","duration_minutes","duration_seconds","distance_km",
  "avg_hr","avg_power","load_source","load_coverage_pct"]);
 const rows=Array.isArray(raw)?raw:raw?.data;
 if(!Array.isArray(rows)||rows.length>=121||rows.some(row=>
   !row||typeof row.id!=="string"||!row.id||
   row.athlete_id!==workout.athlete_id||row.sport!==workout.sport||
   !day(row.date)||row.date<earliest||row.date>workout.date)||
   new Set(rows.map(row=>row.id)).size!==rows.length)
   return {state:"unavailable",reason:"history_not_verified"};
 const comparison=compareMatchedEffort(rows,workout.date,workout.sport);
 if(comparison.state==="descriptive_only")
   return {state:"descriptive_only",comparison};
 return {state:comparison.state,reason:comparison.reason??"more_comparable_history_needed"};
}
