import {describe,it,expect,vi} from 'vitest';
import {handleAthleteSessionReflection} from '../../../base44/shared/athleteSessionReflection';
const workout={id:'workout-one',athlete_id:'athlete-one',created_by_id:'owner-one'};
const profile={id:'athlete-one',created_by_id:'owner-one'};
const request=(body:any,method='POST')=>new Request('https://example.test/athleteSessionReflection',{
 method,headers:{'Content-Type':'application/json'},...method==='POST'?{body:JSON.stringify(body)}:{},
});
const input=(action='read',extra={})=>({action,athlete_id:'athlete-one',workout_id:'workout-one',...extra});
function fixture({userId='owner-one',profileOwner='owner-one',workoutOwner='athlete-one',verifiedLink='athlete-one',saved=[] as any[]}={}){
 const filter=vi.fn(async()=>saved);
 const create=vi.fn(async(row:any)=>({id:'new-reflection',...row}));
 const update=vi.fn(async()=>({id:'saved-reflection'}));
 const users=vi.fn(async()=>({id:userId,data:{verified_athlete_profile_id:verifiedLink}}));
 const base44={
  auth:{me:vi.fn(async()=>userId?{id:userId}:null)},
  asServiceRole:{entities:{
   User:{get:users},
   AthleteProfile:{get:vi.fn(async()=>({...profile,created_by_id:profileOwner}))},
   WorkoutSession:{get:vi.fn(async()=>({...workout,athlete_id:workoutOwner}))},
   AthleteSessionReflection:{filter,create,update},
  }},
 };
 return {base44,filter,create,update};
}
describe('private athlete post-workout reflections',()=>{
 it('requires authenticated exact owner and workout before reading even an empty record',async()=>{
  const anon=fixture({userId:''});
  expect((await handleAthleteSessionReflection(anon.base44,request(input()))).status).toBe(401);
  expect(anon.filter).not.toHaveBeenCalled();
  const foreign=fixture({userId:'foreign-user',profileOwner:'another-user',verifiedLink:'unrelated-profile'});
  expect((await handleAthleteSessionReflection(foreign.base44,request(input()))).status).toBe(404);
  expect(foreign.filter).not.toHaveBeenCalled();
  const mismatched=fixture({workoutOwner:'foreign-athlete'});
  expect((await handleAthleteSessionReflection(mismatched.base44,request(input()))).status).toBe(404);
  expect(mismatched.filter).not.toHaveBeenCalled();
 });
 it('reads only an exact private scoped reflection and never exposes raw entity metadata',async()=>{
  const saved=[{id:'reflection-one',user_id:'owner-one',workout_id:'workout-one',
    athlete_id:'athlete-one',perceived_effort:7,note:'felt heavy',private_key:'never_return'}];
  const {base44,filter}=fixture({saved});
  const res=await handleAthleteSessionReflection(base44,request(input()));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({state:'saved',reflection:{perceived_effort:7,note:'felt heavy'}});
  expect(filter).toHaveBeenCalledWith({workout_id:'workout-one',athlete_id:'athlete-one',user_id:'owner-one'},'-created_date',2);
 });
 it('creates a separate reflection with validated RPE but no AI or plan modification',async()=>{
  const {base44,create,update}=fixture();
  const res=await handleAthleteSessionReflection(base44,request(input('save',{perceived_effort:8,note:' hard uphill ' })));
  expect(res.status).toBe(200);
  expect(create).toHaveBeenCalledWith({workout_id:'workout-one',athlete_id:'athlete-one',
    user_id:'owner-one',perceived_effort:8,note:'hard uphill'});
  expect(update).not.toHaveBeenCalled();
  expect(base44.asServiceRole.entities).not.toHaveProperty('TrainingPlan');
  expect(base44.asServiceRole.entities).not.toHaveProperty('WorkoutFeedback');
 });
 it('updates only an existing, exactly owned private reflection',async()=>{
  const saved=[{id:'reflection-one',user_id:'owner-one',workout_id:'workout-one',
    athlete_id:'athlete-one',perceived_effort:5}];
  const {base44,create,update}=fixture({saved});
  expect((await handleAthleteSessionReflection(base44,request(input('save',{perceived_effort:6,note:''})))).status).toBe(200);
  expect(update).toHaveBeenCalledWith('reflection-one',{perceived_effort:6,note:''});
  expect(create).not.toHaveBeenCalled();
 });
 it('requires explicit one-time consent before using the stored RPE for a read-only review',async()=>{
  const saved=[{id:'reflection-one',user_id:'owner-one',workout_id:'workout-one',
    athlete_id:'athlete-one',perceived_effort:9,note:'private sensitive diary note'}];
  const {base44,create,update}=fixture({saved});
  expect((await handleAthleteSessionReflection(base44,request(input('review')))).status).toBe(400);
  const approved=await handleAthleteSessionReflection(base44,
    request(input('review',{consent_to_review:true})));
  expect(approved.status).toBe(200);
  const result=await approved.json();
  expect(result).toMatchObject({state:'review',source:'athlete_report_and_saved_workout',
    perceived_effort:9,plan_review:{plan_unchanged:true,reflection_not_shared_with_plan_ai:true}});
  expect(result.observation).toMatch(/high perceived effort/);
  expect(JSON.stringify(result)).not.toContain('private sensitive diary note');
  expect(create).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  expect(base44.asServiceRole.entities).not.toHaveProperty('CoachMessage');
  expect(base44.asServiceRole.entities).not.toHaveProperty('TrainingPlanSession');
 });
 it('does not allow the browser to override effort, include sensitive notes or forge a review',async()=>{
  const saved=[{id:'reflection-one',user_id:'owner-one',workout_id:'workout-one',
    athlete_id:'athlete-one',perceived_effort:4,note:'never share'}];
  const {base44}=fixture({saved});
  for(const extra of [{consent_to_review:false},
    {consent_to_review:true,perceived_effort:10},
    {consent_to_review:true,include_note:true},
    {consent_to_review:true,note:'forged'}]){
    expect((await handleAthleteSessionReflection(base44,
      request(input('review',extra)))).status).toBe(400);
  }
  const result=await (await handleAthleteSessionReflection(base44,
    request(input('review',{consent_to_review:true})))).json();
  expect(result.perceived_effort).toBe(4);
  expect(JSON.stringify(result)).not.toContain('never share');
  expect(result.observation).toMatch(/relatively low perceived effort/);
 });
 it('never reviews a missing or malformed stored RPE',async()=>{
  const missing=fixture();
  expect((await handleAthleteSessionReflection(missing.base44,
    request(input('review',{consent_to_review:true})))).status).toBe(409);
  const corrupt=fixture({saved:[{id:'r1',user_id:'owner-one',
    workout_id:'workout-one',athlete_id:'athlete-one',perceived_effort:500}]});
  expect((await handleAthleteSessionReflection(corrupt.base44,
    request(input('review',{consent_to_review:true})))).status).toBe(409);
 });
 it('rejects forged input, invalid effort, excessive notes and duplicate stored records',async()=>{
  const {base44,create}=fixture();
  for(const extra of [{perceived_effort:0},{perceived_effort:11},{perceived_effort:4.3},
    {perceived_effort:6,note:'x'.repeat(501)},
    {perceived_effort:6,training_plan_id:'malicious'}]){
    expect((await handleAthleteSessionReflection(base44,request(input('save',extra)))).status).toBe(400);
  }
  expect(create).not.toHaveBeenCalled();
  const mismatch=fixture({saved:[{id:'x',user_id:'somebody-else',workout_id:'workout-one',athlete_id:'athlete-one'}]});
  expect((await handleAthleteSessionReflection(mismatch.base44,request(input()))).status).toBe(503);
  expect((await handleAthleteSessionReflection(base44,request(input(),'GET'))).status).toBe(405);
 });
});
