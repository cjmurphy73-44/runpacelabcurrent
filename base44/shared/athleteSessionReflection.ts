import {isRecordId} from './ownership.ts';
import {resolveAthleteIntelligenceOwner} from './resolveAthleteIntelligenceOwner.ts';

function json(data:any,status=200){return Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});}
export async function handleAthleteSessionReflection(base44:any,req:Request){
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 const user=await base44.auth.me().catch(()=>null);
 if(!user?.id)return json({error:'Unauthorized'},401);
 const body=await req.json().catch(()=>null);
 if(!body||typeof body!=='object'||Array.isArray(body)||
    !['read','save','review'].includes(body.action)||
    !isRecordId(body.workout_id)||!isRecordId(body.athlete_id))
    return json({error:'Invalid request'},400);
 const profile=await resolveAthleteIntelligenceOwner(base44,user,body.athlete_id).catch(()=>null);
 if(!profile)return json({error:'Not found'},404);
 const workout=await base44.asServiceRole.entities.WorkoutSession.get(body.workout_id).catch(()=>null);
 if(!workout||workout.id!==body.workout_id||workout.athlete_id!==profile.id)
   return json({error:'Not found'},404);
 const reflection=base44.asServiceRole.entities.AthleteSessionReflection;
 if(!reflection?.filter)return json({error:'Reflection unavailable'},503);
 try{
   const response=await reflection.filter({workout_id:body.workout_id,athlete_id:profile.id,user_id:user.id},'-created_date',2);
   const rows=Array.isArray(response)?response:response?.data;
   if(!Array.isArray(rows)||rows.length>1||
      rows.some((r:any)=>!r||!isRecordId(r.id)||r.workout_id!==body.workout_id||
        r.athlete_id!==profile.id||r.user_id!==user.id))
      return json({error:'Reflection unavailable'},503);
   const previous=rows[0];
   if(body.action==='read')return json({state:previous?'saved':'empty',
     reflection:previous?{perceived_effort:previous.perceived_effort,note:previous.note??''}:null});
   if(body.action==='review'){
     // Per-request consent, not a permanent permission. A private note is
     // deliberately excluded from the coaching review and model prompts.
     if(body.consent_to_review!==true ||
       Object.keys(body).some(k=>!['action','workout_id','athlete_id','consent_to_review'].includes(k)))
       return json({error:'Explicit review consent required'},400);
     if(!previous || !Number.isInteger(previous.perceived_effort) ||
        previous.perceived_effort<1 || previous.perceived_effort>10)
       return json({error:'Save an effort rating before reviewing'},409);
     const rpe=previous.perceived_effort;
     const minutes=typeof workout.duration_minutes==='number'&&
       Number.isFinite(workout.duration_minutes)&&workout.duration_minutes>0&&
       workout.duration_minutes<=720?Math.round(workout.duration_minutes):null;
     const distance=typeof workout.distance_km==='number'&&
       Number.isFinite(workout.distance_km)&&workout.distance_km>0&&
       workout.distance_km<=1000?Number(workout.distance_km.toFixed(2)):null;
     const sport=typeof workout.sport==='string'&&workout.sport.length<50?
       workout.sport:'training';
     const recorded=[minutes===null?null:`${minutes} recorded minutes`,
       distance===null?null:`${distance} recorded km`].filter(Boolean);
     const observation=rpe>=8
       ?'You reported high perceived effort. Compare this with how similar sessions usually feel, and review upcoming training if the change persists.'
       :rpe>=5
         ?'You reported moderate perceived effort. Use this as personal context alongside your recorded training, rather than a readiness score.'
         :'You reported relatively low perceived effort. This is useful subjective context, but by itself does not establish improved fitness or readiness.';
     return json({state:'review',source:'athlete_report_and_saved_workout',
       perceived_effort:rpe,sport,recorded,
       observation,
       plan_review:{state:'optional',next_action:'Open your training plan to review upcoming sessions and request a separate evidence-based proposal.',
         plan_unchanged:true,reflection_not_shared_with_plan_ai:true},
       limits:['Self-reported effort is not a diagnosis or a physiological measurement.',
         'No private note was read into this review or sent to an AI model.',
         'No coach message, training plan, or recovery score was changed.']});
   }
   // An athlete reflection is an explicit personal report, not inferred from
   // training data, and cannot automatically update AI or planning records.
   const effort=body.perceived_effort;
   const note=body.note??'';
   if(!Number.isInteger(effort)||effort<1||effort>10||
      typeof note!=='string'||note.length>500||
      Object.keys(body).some(key=>!['action','workout_id','athlete_id','perceived_effort','note'].includes(key)))
      return json({error:'Invalid reflection'},400);
   const data={perceived_effort:effort,note:note.trim()};
   if(previous){
     if(!reflection.update)return json({error:'Reflection unavailable'},503);
     await reflection.update(previous.id,data);
   }else{
     if(!reflection.create)return json({error:'Reflection unavailable'},503);
     await reflection.create({workout_id:body.workout_id,athlete_id:profile.id,user_id:user.id,...data});
   }
   return json({state:'saved',reflection:data});
 }catch{
   return json({error:'Reflection unavailable'},503);
 }
}
