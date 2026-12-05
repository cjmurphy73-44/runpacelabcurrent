import {describe,it,expect,vi} from "vitest";
import {resolveHomeAthleteProfile} from "../../lib/resolveHomeAthleteProfile";
const user={id:"existing-user",data:{verified_athlete_profile_id:"saved-athlete"}};
const db=(get,filter=[])=>({get:vi.fn(async()=>get),filter:vi.fn(async()=>filter)});
describe("existing athlete onboarding regression",()=>{
 it("restores RLS-visible linked athlete even when client response omits created_by_id",async()=>{
   const entity=db({id:"saved-athlete",first_name:"Saved",sex:"female"});
   const resolved=await resolveHomeAthleteProfile(entity,user);
   expect(resolved).toMatchObject({
     profile:{id:"saved-athlete",first_name:"Saved"},
     hasExistingLink:true,canBeginOnboarding:false,
   });
   expect(entity.filter).not.toHaveBeenCalled();
 });
 it("does not open onboarding when a linked profile is temporarily unreadable",async()=>{
   const entity=db(null,[]);
   entity.get.mockRejectedValueOnce(new Error("get failed"));
   expect(await resolveHomeAthleteProfile(entity,user)).toMatchObject({
     profile:null,hasExistingLink:true,canBeginOnboarding:false,
   });
 });
 it("recovers exact owner-scoped profile when linked get cannot resolve",async()=>{
   const entity=db(null,[{id:"saved-athlete",created_by_id:"existing-user",first_name:"Saved"}]);
   const resolved=await resolveHomeAthleteProfile(entity,user);
   expect(resolved.profile.id).toBe("saved-athlete");
   expect(resolved.canBeginOnboarding).toBe(false);
   expect(entity.filter).toHaveBeenCalledWith({created_by_id:"existing-user"},"-updated_date",50);
 });
 it("never selects a foreign row returned by a compromised owner filter",async()=>{
   const entity=db(null,[{id:"another-athlete",created_by_id:"someone-else"}]);
   const resolved=await resolveHomeAthleteProfile(entity,user);
   expect(resolved.profile).toBeNull();
   expect(resolved.canBeginOnboarding).toBe(false);
 });
 it("allows true first-time onboarding only after a verified empty profile query",async()=>{
   const entity=db(null,[]);
   const resolved=await resolveHomeAthleteProfile(entity,{id:"new-user"});
   expect(resolved).toMatchObject({
     profile:null,hasExistingLink:false,canBeginOnboarding:true,
   });
   expect(entity.get).not.toHaveBeenCalled();
 });
 it("reads an SDK envelope without dropping the verified profile", async () => {
   const entity = db({ data: { id: "saved-athlete" } });
   expect(await resolveHomeAthleteProfile(entity, user)).toMatchObject({
     profile: { id: "saved-athlete" }, canBeginOnboarding: false,
   });
 });
 it("keeps a stale verified link in recovery even when another owned profile is visible", async () => {
   const entity = db(null, { data: [{ id: "different-profile", created_by_id: user.id }] });
   expect(await resolveHomeAthleteProfile(entity, user)).toMatchObject({
     profile: null, hasExistingLink: true, canBeginOnboarding: false,
   });
 });
 it("requires a verified empty list before opening onboarding", async () => {
   const entity = db(null, { data: [{ id: "unexpected", created_by_id: "other-user" }] });
   expect(await resolveHomeAthleteProfile(entity, { id: "new-user" })).toMatchObject({
     profile: null, canBeginOnboarding: false,
   });
 });
 it("fails closed on a rejected or incomplete owner profile response",async()=>{
   const entity=db(null,[]);
   entity.filter.mockResolvedValueOnce(null);
   await expect(resolveHomeAthleteProfile(entity,user)).rejects.toThrow("Profile resolution incomplete");
   const many=db(null,Array.from({length:50},(_,i)=>({id:"p"+i,created_by_id:"existing-user"})));
   await expect(resolveHomeAthleteProfile(many,user)).rejects.toThrow("Profile resolution incomplete");
 });
});
