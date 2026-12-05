import { isRecordId } from './ownership.ts';

// Destructive self-service operations must verify the exact owner and a
// deliberate typed confirmation *on the server*, not just a browser dialog.
const CONFIRMATION = 'DELETE MY TRAINING DATA';
const DELETION_ENTITIES = [
  'WorkoutSession','WorkoutAsset','CorosRecordingArchive','WorkoutOriginalRecording',
  'DailyMetrics','TrainingPlan','TrainingPlanSession','WorkoutFeedback',
  'CoachMessage','WebhookEvent','GarminConnection','StravaConnection',
  'CorosConnection','WearableConnection','LabResult',
] as const;

const reply = (value: any, status = 200) => Response.json(value, {
  status, headers:{'Cache-Control':'private, no-store'},
});

export async function resetOwnedAthleteData(base44: any, req: Request) {
  if (req.method !== 'POST') return reply({error:'Method not allowed'},405);
  const user=await base44.auth.me().catch(()=>null);
  if (!user?.id) return reply({error:'Unauthorized'},401);
  const body=await req.json().catch(()=>null);
  if (!body || typeof body!=='object' || Array.isArray(body) ||
      Object.keys(body).some(key=>!['athlete_id','confirmation'].includes(key)) ||
      !isRecordId(body.athlete_id) || body.confirmation!==CONFIRMATION) {
    return reply({error:'Type DELETE MY TRAINING DATA to confirm the requested athlete reset.'},400);
  }
  const profile=await base44.asServiceRole.entities.AthleteProfile.get(body.athlete_id).catch(()=>null);
  if (!profile || profile.id!==body.athlete_id || profile.created_by_id!==user.id) {
    // Even administrators must use the actual athlete owner's account for this
    // self-service endpoint. Never allow guessing another user's ID.
    return reply({error:'Athlete profile not found'},404);
  }
  const entities=base44.asServiceRole.entities;
  const failures:string[]=[];
  let completed=0;
  // Each deletion is separately accounted for. The hosted DB does not provide
  // a multi-entity transaction, so a partial reset is never reported as success.
  for(const name of DELETION_ENTITIES) {
    const target=entities[name];
    if(!target?.deleteMany){failures.push(name);continue;}
    try {
      await target.deleteMany({athlete_id:profile.id});
      completed++;
    } catch {
      failures.push(name);
    }
  }
  if(failures.length) {
    console.warn('Partial athlete reset:',{failed_entities:failures,completed});
    return reply({success:false,partial:true,completed,failed_entities:failures,
      error:'Some training records could not be deleted. Do not assume the reset is complete.'},503);
  }
  return reply({success:true,deleted_categories:completed});
}
