// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { handleAccountDeletion } from '../../../base44/shared/accountDeletionHandler';

const account='owner-account-test';
const req=(body:any,method='POST')=>new Request('https://test.example/deleteAccount',{
  method,body:method==='POST'?JSON.stringify(body):undefined,
});
const confirmation={confirmation:'DELETE MY ACCOUNT'};
function fixture(options:{anonymous?:boolean;failed?:string;foreignProfile?:boolean;manyProfiles?:boolean}={}){
  const entities:Record<string,any>={};
  const names=['CorosRecordingArchive','WorkoutOriginalRecording',
    'WorkoutSession','WorkoutAsset','DailyMetrics','TrainingPlan','TrainingPlanSession',
    'CoachMessage','WorkoutFeedback','GarminConnection','StravaConnection','CorosConnection',
    'WearableConnection','LabResult','BetaFeedback','CoachAthleteAssignment','Subscription','WebhookEvent',
    'AthleteHealthJournal','AthleteHealthConsent'];
  const calls:string[]=[];
  for(const name of names)entities[name]={deleteMany:vi.fn(async (scope:any)=>{
    calls.push(name);
    expect(Object.values(scope)).not.toContain('foreign-account');
    expect(Object.values(scope).some(value=>value==='owner-account-test'||value==='owned-athlete')).toBe(true);
    if(options.failed===name)throw new Error('synthetic storage error');
    return {deleted:1};
  })};
  for(const name of ['AthleteHealthJournal','AthleteHealthConsent']){
    entities[name].filter=vi.fn(async()=>[]);
  }
  entities.AthleteProfile={
    filter:vi.fn(async ()=> options.manyProfiles?
      Array.from({length:101},(_,i)=>({id:'a-'+i,created_by_id:account})):
      [{id:'owned-athlete',created_by_id:options.foreignProfile?'foreign-account':account}]),
    deleteMany:vi.fn(async ()=>{calls.push('AthleteProfile');if(options.failed==='AthleteProfile')throw Error('failed');}),
  };
  entities.User={delete:vi.fn(async (id:string)=>{
    expect(id).toBe(account);calls.push('User');
    if(options.failed==='User')throw Error('failed');
  })};
  const base44={auth:{me:vi.fn(async ()=>options.anonymous?null:{id:account})},asServiceRole:{entities}};
  return {base44,entities,calls};
}
describe('personal data erasure security',()=>{
  it('rejects anonymous deletion before any service-role read',async()=>{
    const f=fixture({anonymous:true});
    expect((await handleAccountDeletion(f.base44 as any,req(confirmation))).status).toBe(401);
    expect(f.entities.AthleteProfile.filter).not.toHaveBeenCalled();
  });
  it('requires the exact confirmation and method',async()=>{
    const f=fixture();
    for(const body of [{},{confirmation:'DELETE'},{...confirmation,force:true}]){
      expect((await handleAccountDeletion(f.base44 as any,req(body))).status).toBe(400);
    }
    expect((await handleAccountDeletion(f.base44 as any,req({},'GET'))).status).toBe(405);
    expect(f.entities.AthleteProfile.filter).not.toHaveBeenCalled();
  });
  it('fails closed for uncertain or foreign-owned profile scope',async()=>{
    for(const opts of [{foreignProfile:true},{manyProfiles:true}]){
      const f=fixture(opts);
      expect((await handleAccountDeletion(f.base44 as any,req(confirmation))).status).toBe(503);
      expect(f.entities.User.delete).not.toHaveBeenCalled();
    }
  });
  it('does not delete the account or profile when any preceding data cleanup fails',async()=>{
    const f=fixture({failed:'DailyMetrics'});
    const response=await handleAccountDeletion(f.base44 as any,req(confirmation));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      success:false,partial:true,failed_categories:['DailyMetrics'],
    });
    expect(f.entities.AthleteProfile.deleteMany).not.toHaveBeenCalled();
    expect(f.entities.User.delete).not.toHaveBeenCalled();
  });
  it('never deletes the account when a private journal or consent erasure fails',async()=>{
    for (const table of ['AthleteHealthJournal','AthleteHealthConsent']) {
      const f=fixture({failed:table});
      const result=await handleAccountDeletion(f.base44 as any,req(confirmation));
      expect(result.status).toBe(503);
      expect(f.entities.User.delete).not.toHaveBeenCalled();
      expect(f.entities.AthleteProfile.deleteMany).not.toHaveBeenCalled();
    }
  });
  it('does not remove the account when a journal delete is acknowledged but private records persist',async()=>{
    const f=fixture();
    f.entities.AthleteHealthJournal.filter.mockResolvedValueOnce([{
      athlete_id:'owned-athlete',date:'2026-11-30',id:'private-row',
    }]);
    const res=await handleAccountDeletion(f.base44 as any,req(confirmation));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({failed_categories:['AthleteHealthJournal']});
    expect(f.entities.User.delete).not.toHaveBeenCalled();
    expect(f.entities.AthleteProfile.deleteMany).not.toHaveBeenCalled();
  });
  it('does not delete the user if profile cleanup cannot finish',async()=>{
    const f=fixture({failed:'AthleteProfile'});
    expect((await handleAccountDeletion(f.base44 as any,req(confirmation))).status).toBe(503);
    expect(f.entities.User.delete).not.toHaveBeenCalled();
  });
  it('requires all scoped data erasures and user deletion to succeed',async()=>{
    const f=fixture();
    const response=await handleAccountDeletion(f.base44 as any,req(confirmation));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({success:true});
    expect(f.calls.indexOf('User')).toBeGreaterThan(f.calls.indexOf('AthleteProfile'));
  });
});