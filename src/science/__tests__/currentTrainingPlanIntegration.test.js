import {describe,it,expect,vi} from "vitest";
import {loadCurrentAthletePlan} from "../../services/currentTrainingPlan";
const athlete="athlete-1";
const plan=(status,id)=>({id,athlete_id:athlete,status});
function source(drafts=[],active=[]){
 const filter=vi.fn(async(query)=>query.status==="draft"?drafts:active);
 return {TrainingPlan:{filter}};
}
describe("Plan UI shares reliable active/draft state",()=>{
 it("selects a draft without claiming it is the active plan",async()=>{
  const s=source([plan("draft","draft-1")],[plan("active","live-1")]);
  const result=await loadCurrentAthletePlan(s,athlete);
  expect(result).toMatchObject({plan:{id:"draft-1"},activePlan:{id:"live-1"},hasDraft:true});
  expect(s.TrainingPlan.filter).toHaveBeenCalledWith(
    {athlete_id:athlete,status:"active"},"-created_date",2);
 });
 it("returns no plan only when both reads succeeded with no records",async()=>{
  expect(await loadCurrentAthletePlan(source(),athlete))
    .toMatchObject({plan:null,activePlan:null,hasDraft:false});
 });
 it("does not present backend outages as an empty new-plan invitation",async()=>{
  const s=source();s.TrainingPlan.filter.mockRejectedValueOnce(new Error("network down"));
  await expect(loadCurrentAthletePlan(s,athlete)).rejects.toThrow("network down");
  const malformed=source();malformed.TrainingPlan.filter.mockResolvedValueOnce(null);
  await expect(loadCurrentAthletePlan(malformed,athlete)).rejects.toThrow("plan_history_unverified");
 });
 it("rejects foreign records and multiple active plans",async()=>{
  await expect(loadCurrentAthletePlan(source([{...plan("draft","d"),athlete_id:"foreign"}]),athlete))
    .rejects.toThrow("plan_history_unverified");
  await expect(loadCurrentAthletePlan(source([],[
    plan("active","one"),plan("active","two")]),athlete))
    .rejects.toThrow("plan_history_unverified");
 });
 it("allows multiple drafts but makes their presence explicit",async()=>{
  const result=await loadCurrentAthletePlan(source([
    plan("draft","new"),plan("draft","old")]),athlete);
  expect(result).toMatchObject({plan:{id:"new"},hasDraft:true,multipleDrafts:true});
 });
});