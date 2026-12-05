// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { resetOwnedAthleteData } from '../../../base44/shared/resetOwnedAthleteData';

const athlete='athlete-owned-test',owner='owner-test';
const request=(body:any,method='POST')=>new Request('https://test.example/resetAthleteData',{
  method,body:method==='POST'?JSON.stringify(body):undefined,
});
const confirmation={athlete_id:athlete,confirmation:'DELETE MY TRAINING DATA'};
function fixture(opts:{authenticated?:boolean;profileOwner?:string;failed?:string}={}) {
  const deletes:Record<string,any>={};
  const names=['WorkoutSession','WorkoutAsset','CorosRecordingArchive','WorkoutOriginalRecording',
    'DailyMetrics','TrainingPlan','TrainingPlanSession','WorkoutFeedback','CoachMessage',
    'WebhookEvent','GarminConnection','StravaConnection','CorosConnection','WearableConnection','LabResult'];
  for(const name of names) deletes[name]={
    deleteMany:vi.fn(async (where:any)=>{
      expect(where).toEqual({athlete_id:athlete});
      if(opts.failed===name) throw new Error('database unavailable');
      return {deleted:1};
    }),
  };
  const get=vi.fn(async ()=>({id:athlete,created_by_id:opts.profileOwner??owner}));
  const base44={auth:{me:vi.fn(async()=>opts.authenticated===false?null:{id:owner,role:'admin'})},
    asServiceRole:{entities:{AthleteProfile:{get},...deletes}}};
  return {base44,deletes,get};
}
describe('self-service training reset security acceptance',()=>{
  it('blocks anonymous requests without any profile or delete reads',async()=>{
    const f=fixture({authenticated:false});
    expect((await resetOwnedAthleteData(f.base44 as any,request(confirmation))).status).toBe(401);
    expect(f.get).not.toHaveBeenCalled();
    expect(f.deletes.WorkoutSession.deleteMany).not.toHaveBeenCalled();
  });
  it('blocks absent or incorrect confirmation before service-role access',async()=>{
    const f=fixture();
    for(const body of [
      {athlete_id:athlete},{...confirmation,confirmation:'YES'},
      {...confirmation,extra:'ignore'},{...confirmation,athlete_id:'../foreign'},
    ]) {
      expect((await resetOwnedAthleteData(f.base44 as any,request(body))).status).toBe(400);
    }
    expect(f.get).not.toHaveBeenCalled();
  });
  it('never permits cross-athlete resets even for an admin role',async()=>{
    const f=fixture({profileOwner:'other-owner'});
    expect((await resetOwnedAthleteData(f.base44 as any,request(confirmation))).status).toBe(404);
    expect(f.deletes.WorkoutSession.deleteMany).not.toHaveBeenCalled();
  });
  it('deletes the exact owner scope, returning full success only when every category completes',async()=>{
    const f=fixture();
    const response=await resetOwnedAthleteData(f.base44 as any,request(confirmation));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({success:true,deleted_categories:15});
    for(const table of Object.values(f.deletes))expect(table.deleteMany).toHaveBeenCalledTimes(1);
  });
  it('reports a partial destructive operation, never a successful full reset',async()=>{
    const f=fixture({failed:'DailyMetrics'});
    const response=await resetOwnedAthleteData(f.base44 as any,request(confirmation));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      success:false,partial:true,completed:14,failed_entities:['DailyMetrics'],
    });
    expect(f.deletes.WorkoutSession.deleteMany).toHaveBeenCalledTimes(1);
    expect(f.deletes.LabResult.deleteMany).toHaveBeenCalledTimes(1);
  });
  it('rejects GET, without touching live data',async()=>{
    const f=fixture();
    expect((await resetOwnedAthleteData(f.base44 as any,request({},'GET'))).status).toBe(405);
    expect(f.get).not.toHaveBeenCalled();
  });
});