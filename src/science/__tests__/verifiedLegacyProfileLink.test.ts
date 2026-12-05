import {describe,it,expect,vi} from 'vitest';
import {resolveAthleteIntelligenceOwner} from '../../../base44/shared/resolveAthleteIntelligenceOwner';
import {handleAthleteUnderstanding} from '../../../base44/shared/athleteUnderstanding';
const uid='current-owner',aid='old-athlete';
const profile=(creator?:string)=>({id:aid,created_by_id:creator,first_name:'Owner'});
function source({creator='old-identity',storedLink=aid,clientLink=aid,persistedId=uid,lookupFails=false}:
 {creator?:string;storedLink?:string|null;clientLink?:string|null;persistedId?:string;lookupFails?:boolean}={}){
 const read=vi.fn(async()=>lookupFails?null:profile(creator));
 const savedUser=vi.fn(async()=>({id:persistedId,data:{verified_athlete_profile_id:storedLink}}));
 const workouts=vi.fn(async()=>[{id:'w1',athlete_id:aid,date:'2026-11-30',sport:'cycling',duration_minutes:45}]);
 const e={User:{get:savedUser},AthleteProfile:{get:read,filter:vi.fn(async()=>[])},
   WorkoutSession:{filter:workouts},DailyMetrics:{filter:vi.fn(async()=>[])},
   CoachMessage:{filter:vi.fn(async()=>[])}};
 const b={auth:{me:vi.fn(async()=>({id:uid,data:{verified_athlete_profile_id:clientLink}}))},
   asServiceRole:{entities:e}};
 return {b,read,savedUser,workouts};
}
const req=(athlete_id=aid)=>new Request('https://private.test/athleteUnderstanding',
 {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({athlete_id})});
describe('server-verified legacy athlete profile ownership',()=>{
 it('serves the exact linked profile when the original creator identity differs',async()=>{
  const {b,workouts}=source();
  const response=await handleAthleteUnderstanding(b,req());
  expect(response.status).toBe(200);
  expect(workouts).toHaveBeenCalledTimes(1);
  expect((await response.json()).privacy.journal_included).toBe(false);
 });
 it('accepts exact SDK data envelopes for both server profile and persisted User',async()=>{
  const {b,read,savedUser,workouts}=source();
  read.mockResolvedValueOnce({data:profile('old-identity')} as any);
  savedUser.mockResolvedValueOnce({data:{id:uid,data:{verified_athlete_profile_id:aid}}} as any);
  expect((await handleAthleteUnderstanding(b,req())).status).toBe(200);
  expect(workouts).toHaveBeenCalledOnce();
 });
 it('never accepts a client-supplied link when the persisted User record does not confirm it',async()=>{
  const {b,workouts}=source({storedLink:'another-profile',clientLink:aid});
  const result=await handleAthleteUnderstanding(b,req());
  expect(result.status).toBe(404);
  expect(workouts).not.toHaveBeenCalled();
 });
 it('never accepts a different persisted User identity or an unreadable user',async()=>{
  const first=source({persistedId:'someone-else'});
  expect((await handleAthleteUnderstanding(first.b,req())).status).toBe(404);
  expect(first.workouts).not.toHaveBeenCalled();
  const second=source();second.savedUser.mockRejectedValueOnce(new Error('database offline'));
  expect((await handleAthleteUnderstanding(second.b,req())).status).toBe(404);
  expect(second.workouts).not.toHaveBeenCalled();
 });
 it('never accepts a profile other than the exact requested ID',async()=>{
  const {b,read,workouts}=source();
  read.mockResolvedValueOnce({id:'other-profile',created_by_id:uid,first_name:'Other'});
  expect((await handleAthleteUnderstanding(b,req())).status).toBe(404);
  expect(workouts).not.toHaveBeenCalled();
 });
 it('supports direct creator ownership without a stored link',async()=>{
  const {b,workouts,savedUser}=source({creator:uid,storedLink:null});
  expect((await handleAthleteUnderstanding(b,req())).status).toBe(200);
  expect(workouts).toHaveBeenCalledOnce();
  expect(savedUser).not.toHaveBeenCalled();
 });
 it('does not grant a link merely because the browser can display a foreign profile',async()=>{
  const {b,workouts}=source({creator:'someone-else',storedLink:null});
  expect((await handleAthleteUnderstanding(b,req())).status).toBe(404);
  expect(workouts).not.toHaveBeenCalled();
 });
 it('helper is read-only: no ownership write or journal read operation exists',async()=>{
  const {b}=source();
  const found=await resolveAthleteIntelligenceOwner(b,{id:uid},aid);
  expect(found?.id).toBe(aid);
  expect(b.asServiceRole.entities.User).not.toHaveProperty('update');
  expect(b.asServiceRole.entities).not.toHaveProperty('AthleteHealthJournal');
 });
});
