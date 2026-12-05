// Fail-closed account deletion. The platform does not offer an atomic
// transaction across Base44 entities, so preserve the account until every
// scoped personal-data cleanup has been acknowledged. Partial deletion is
// explicit and retryable instead of falsely reporting erasure.
const reply = (body: unknown, status = 200) =>
  Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function handleAccountDeletion(base44:any, req:Request) {
  if(req.method!=='POST')return reply({error:'Method not allowed'},405);
  const user=await base44.auth.me().catch(()=>null);
  if(!user?.id)return reply({error:'Unauthorized'},401);
  const body=await req.json().catch(()=>null);
  if(!body || typeof body!=='object' || Array.isArray(body) ||
     Object.keys(body).some(k=>k!=='confirmation') ||
     body.confirmation!=='DELETE MY ACCOUNT')return reply({
       error:'Type DELETE MY ACCOUNT to confirm permanent account deletion.',
     },400);
  const e=base44.asServiceRole.entities;
  const owned={created_by_id:user.id};
  let profiles:any[];
  try {
    profiles=await e.AthleteProfile.filter(owned,'id',101,0,['id','created_by_id']);
    if(!Array.isArray(profiles) || profiles.length>100 ||
       profiles.some(p=>!p || p.created_by_id!==user.id || !p.id))
       throw new Error('profile scope incomplete');
  }catch{return reply({success:false,error:'Owned profile list could not be verified; account not deleted.'},503);}
  const ids=profiles.map(p=>p.id);
  const tasks:[string,()=>Promise<unknown>][]=[
    ['CorosRecordingArchive',()=>e.CorosRecordingArchive.deleteMany({owner_user_id:user.id})],
    ['WorkoutOriginalRecording',()=>e.WorkoutOriginalRecording.deleteMany({owner_user_id:user.id})],
    ...['WorkoutSession','WorkoutAsset','DailyMetrics','TrainingPlan','TrainingPlanSession',
      'CoachMessage','WorkoutFeedback','GarminConnection','StravaConnection',
      'CorosConnection','WearableConnection','LabResult','BetaFeedback',
    ].map(name=>[name,()=>e[name].deleteMany(owned)] as [string,()=>Promise<unknown>]),
    ['CoachAthleteAssignment',()=>e.CoachAthleteAssignment.deleteMany({coach_user_id:user.id})],
    ['BetaFeedback:submitted',()=>e.BetaFeedback.deleteMany({submitted_by_user_id:user.id})],
    ...ids.flatMap(id=>[
      ['CoachAthleteAssignment:athlete',()=>e.CoachAthleteAssignment.deleteMany({athlete_profile_id:id})],
      ['WebhookEvent',()=>e.WebhookEvent.deleteMany({athlete_id:id})],
      ['AthleteHealthJournal',()=>e.AthleteHealthJournal.deleteMany({athlete_id:id})],
      ['AthleteHealthConsent',()=>e.AthleteHealthConsent.deleteMany({athlete_id:id})],
    ] as [string,()=>Promise<unknown>][]),
    ['Subscription',()=>e.Subscription.deleteMany({user_id:user.id})],
  ];
  const failed:string[]=[];
  for(const [name,action] of tasks) {
    try {await action();}
    catch {failed.push(name);}
  }
  // Particularly sensitive journal and consent records require actual active
  // storage readback. A deleteMany acknowledgement is not durable erasure.
  for(const id of ids){
    for(const name of ['AthleteHealthJournal','AthleteHealthConsent']){
      try{
        const remaining=await e[name].filter({athlete_id:id},'-created_date',1);
        if(!Array.isArray(remaining)||remaining.length>0)failed.push(name);
      }catch{failed.push(name);}
    }
  }
  if(failed.length){
    console.warn('Account deletion partially failed:',{categories:[...new Set(failed)],completed:tasks.length-failed.length});
    return reply({success:false,partial:true,failed_categories:[...new Set(failed)],
      error:'Account deletion was incomplete. Your account remains available for a safe retry.'},503);
  }
  try { await e.AthleteProfile.deleteMany(owned); }
  catch { return reply({success:false,partial:true,failed_categories:['AthleteProfile'],
    error:'Athlete profile cleanup could not finish; account retained for retry.'},503); }
  try { await e.User.delete(user.id); }
  catch {return reply({success:false,partial:true,error:'Account record could not be deleted. Retry or contact support.'},503);}
  return reply({success:true});
}
