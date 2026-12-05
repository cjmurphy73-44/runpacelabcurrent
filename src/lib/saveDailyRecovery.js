import {base44} from "@/api/base44Client";
import {queryClientInstance} from "@/lib/query-client";
import {invalidateAthleteTrainingViews} from "@/lib/invalidateAthleteTrainingViews";

// All six recovery entry points use this function. On confirmed persistence,
// invalidate the same athlete state as device and workout imports. Partial
// successfully persisted batches also invalidate even if a later batch fails.
export async function saveDailyRecovery(athleteId,records) {
 if(typeof athleteId!=="string"||!athleteId||
   !Array.isArray(records)||records.length===0)
   throw new Error("No valid recovery records to save.");
 let created=0,updated=0,confirmed=false;
 try {
   for(let offset=0;offset<records.length;offset+=100){
     const batch=records.slice(offset,offset+100);
     const {data}=await base44.functions.invoke("saveDailyRecovery",{
       athlete_id:athleteId,records:batch,
     });
     if(!Number.isInteger(data?.created)||!Number.isInteger(data?.updated)||
        data.created<0||data.updated<0||data.created+data.updated>batch.length)
       throw new Error("Could not confirm the recovery save.");
     confirmed=true;created+=data.created;updated+=data.updated;
   }
   return {created,updated};
 } finally {
   if(confirmed)await invalidateAthleteTrainingViews(queryClientInstance);
 }
}
