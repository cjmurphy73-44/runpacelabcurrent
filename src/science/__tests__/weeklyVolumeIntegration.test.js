import {describe,it,expect,vi} from "vitest";
import {loadWeeklyVolumeSnapshot,readCalendarRows} from "../../services/weeklyVolumeSnapshot";

const athlete="athlete-one",start="2026-11-23",end="2026-11-29";
const workout=(i,extra={})=>({id:"w"+i,athlete_id:athlete,date:end,duration_minutes:30,...extra});
const plan=(id="plan-current")=>({id,athlete_id:athlete,status:"active"});
const prescribed=(i,planId="plan-current",extra={})=>({
 id:"p"+i,athlete_id:athlete,date:end,training_plan_id:planId,
 prescribed_duration_minutes:50,...extra,
});
const make=(workouts=[],plans=[plan()],sessions=[])=>{
 const query=(rows)=>vi.fn(async(q,order,limit,offset)=>{
   const subset=rows.filter(r=>(!q.training_plan_id||r.training_plan_id===q.training_plan_id));
   return subset.slice(offset||0,(offset||0)+limit);
 });
 return {TrainingPlan:{filter:vi.fn(async()=>plans)},WorkoutSession:{filter:query(workouts)},
   TrainingPlanSession:{filter:query(sessions)}};
};
describe("weekly training model from one active plan and all recorded workouts",()=>{
 it("counts only the active plan, never another draft or retired plan",async()=>{
  const entities=make([workout(1),workout(2)],[plan()],[
   prescribed(1),prescribed(2),prescribed(3,"old-plan")]);
  const result=await loadWeeklyVolumeSnapshot(entities,athlete,start,end);
  expect(result).toMatchObject({state:"available",planned_minutes:100,
    recorded_minutes:60,observed_workouts:2,active_plan_id:"plan-current"});
  expect(entities.TrainingPlanSession.filter.mock.calls[0][0].training_plan_id).toBe("plan-current");
 });
 it("counts valid rest days as zero prescribed minutes without inventing workout duration",async()=>{
  const state=await loadWeeklyVolumeSnapshot(make([workout(1)],[plan()],[
    prescribed(1),prescribed(2,"plan-current",{session_type:"rest",prescribed_duration_minutes:null}),
  ]),athlete,start,end);
  expect(state).toMatchObject({planned_minutes:50,recorded_minutes:30});
 });
 it("uses observed workouts even when no plan is active",async()=>{
  const result=await loadWeeklyVolumeSnapshot(make([workout(1)],[],[]),athlete,start,end);
  expect(result).toMatchObject({state:"available",planned_minutes:0,
   recorded_minutes:30,active_plan_id:null});
 });
 it("prefers a valid saved minute duration and otherwise uses recorded seconds",async()=>{
  const result=await loadWeeklyVolumeSnapshot(make([workout(1,{duration_minutes:null,duration_seconds:3600})]),athlete,start,end);
  expect(result.recorded_minutes).toBe(60);
 });
 it("reads 501 rows through 3 pages instead of clipping at 200",async()=>{
  const data=Array.from({length:501},(_,i)=>workout(i));
  const entities=make(data,[],[]);
  const result=await loadWeeklyVolumeSnapshot(entities,athlete,start,end);
  expect(result.recorded_minutes).toBe(15030);
  expect(entities.WorkoutSession.filter.mock.calls.map(x=>x[3])).toEqual([0,250,500]);
 });
 it("rejects exact 1000-row limit rather than returning incomplete training",async()=>{
  await expect(loadWeeklyVolumeSnapshot(make(Array.from({length:1000},(_,i)=>workout(i))),athlete,start,end))
   .rejects.toThrow("calendar_history_exceeds_limit");
 });
 it("does not invent zero when a backend query fails or returns a partial invalid response",async()=>{
  const broken=make();
  broken.WorkoutSession.filter.mockRejectedValue(new Error("network down"));
  await expect(loadWeeklyVolumeSnapshot(broken,athlete,start,end)).rejects.toThrow("network down");
  broken.WorkoutSession.filter.mockResolvedValueOnce(null);
  await expect(loadWeeklyVolumeSnapshot(broken,athlete,start,end)).rejects.toThrow("calendar_page_unavailable");
 });
 it("rejects foreign rows, duplicate IDs, invalid dates and broken durations",async()=>{
  for(const rows of [[workout(1,{athlete_id:"other"})],[workout(1),workout(1)],
    [workout(1,{date:"2026-02-30"})],[workout(1,{duration_minutes:-7})]]){
   await expect(loadWeeklyVolumeSnapshot(make(rows),athlete,start,end)).rejects.toThrow();
  }
 });
 it("rejects foreign or multiple active plans and unverified sessions",async()=>{
  await expect(loadWeeklyVolumeSnapshot(make([],[plan(),plan("other")]),athlete,start,end))
   .rejects.toThrow("weekly_active_plan_unverified");
  await expect(loadWeeklyVolumeSnapshot(make([],[{...plan(),athlete_id:"other"}]),athlete,start,end))
   .rejects.toThrow("weekly_active_plan_unverified");
  const entities=make([],[plan()],[prescribed(1)]);
  entities.TrainingPlanSession.filter.mockResolvedValueOnce([prescribed(1,"old-plan")]);
  await expect(loadWeeklyVolumeSnapshot(entities,athlete,start,end))
   .rejects.toThrow("weekly_foreign_plan_session");
 });
 it("only queries scoped week and athlete with projected privacy-safe fields",async()=>{
  const entities=make([workout(1)],[],[]);
  await readCalendarRows(entities.WorkoutSession,{},athlete,{$gte:start,$lte:end});
  const call=entities.WorkoutSession.filter.mock.calls[0];
  expect(call[0]).toMatchObject({athlete_id:athlete,date:{$gte:start,$lte:end}});
  expect(call[0]).not.toHaveProperty("private_health_journal");
  expect(call[1]).toBe("date");
 });
});