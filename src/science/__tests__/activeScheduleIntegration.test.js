import {describe,it,expect,vi,beforeEach} from "vitest";
import {loadActiveSchedule} from "../../services/activeSchedule";
const db=vi.hoisted(()=>({
  plan:vi.fn(),sessions:vi.fn(),workouts:vi.fn()
}));
vi.mock("@/api/base44Client",()=>({base44:{entities:{
  TrainingPlan:{filter:db.plan},
  TrainingPlanSession:{filter:db.sessions},
  WorkoutSession:{filter:db.workouts},
}}}));
const athlete="athlete-one",start="2026-11-23",end="2026-11-29";
const plan={id:"active-one",athlete_id:athlete,status:"active"};
const session={id:"session-one",athlete_id:athlete,training_plan_id:"active-one",date:start,status:"completed"};
const linked={id:"workout-one",athlete_id:athlete,training_plan_session_id:"session-one"};
beforeEach(()=>{
 db.plan.mockReset().mockResolvedValue([plan]);
 db.sessions.mockReset().mockResolvedValue([session]);
 db.workouts.mockReset().mockResolvedValue([linked]);
});
describe("schedule and workout history remain connected",()=>{
 it("loads only one verified active plan, its dated sessions and linked recording",async()=>{
  const result=await loadActiveSchedule(athlete,start,end);
  expect(result).toEqual({plan,sessions:[session],
   workoutBySession:{"session-one":"workout-one"},actualBySession:{}});
  expect(db.plan.mock.calls[0][2]).toBe(2);
  expect(db.sessions.mock.calls[0][0].training_plan_id).toBe("active-one");
 });
 it("compares only uniquely linked recorded durations",async()=>{
  db.workouts.mockResolvedValueOnce([{...linked,duration_seconds:2100}]);
  expect((await loadActiveSchedule(athlete,start,end)).actualBySession).toEqual({"session-one":35});
  db.workouts.mockResolvedValueOnce([linked,{...linked,id:"second",duration_minutes:40}]);
  const ambiguous=await loadActiveSchedule(athlete,start,end);
  expect(ambiguous.workoutBySession).toEqual({});
  expect(ambiguous.actualBySession).toEqual({});
 });
 it("accepts genuinely no active plan without querying unrelated sessions",async()=>{
  db.plan.mockResolvedValueOnce([]);
  const result=await loadActiveSchedule(athlete,start,end);
  expect(result.plan).toBeNull();
  expect(result.sessions).toEqual([]);
  expect(db.sessions).not.toHaveBeenCalled();
 });
 it("refuses multiple active plans or a foreign plan instead of guessing",async()=>{
  db.plan.mockResolvedValueOnce([plan,{...plan,id:"active-two"}]);
  await expect(loadActiveSchedule(athlete,start,end)).rejects.toThrow("active_plan_unverified");
  db.plan.mockResolvedValueOnce([{...plan,athlete_id:"other"}]);
  await expect(loadActiveSchedule(athlete,start,end)).rejects.toThrow("active_plan_unverified");
 });
 it("refuses missing or foreign plan sessions and cap overflow",async()=>{
  db.sessions.mockResolvedValueOnce(null);
  await expect(loadActiveSchedule(athlete,start,end)).rejects.toThrow("active_plan_sessions_unverified");
  db.sessions.mockResolvedValueOnce([{...session,training_plan_id:"old"}]);
  await expect(loadActiveSchedule(athlete,start,end)).rejects.toThrow("active_plan_sessions_unverified");
  db.sessions.mockResolvedValueOnce(Array.from({length:51},(_,i)=>({...session,id:"s"+i})));
  await expect(loadActiveSchedule(athlete,start,end)).rejects.toThrow("active_plan_sessions_unverified");
 });
 it("never converts a provider-linked recording failure into a false empty workout",async()=>{
  db.workouts.mockRejectedValueOnce(new Error("provider_error"));
  await expect(loadActiveSchedule(athlete,start,end)).rejects.toThrow("provider_error");
  db.workouts.mockResolvedValueOnce([{...linked,athlete_id:"foreign"}]);
  await expect(loadActiveSchedule(athlete,start,end)).rejects.toThrow("linked_workout_history_unverified");
  db.workouts.mockResolvedValueOnce([{...linked,training_plan_session_id:"different"}]);
  await expect(loadActiveSchedule(athlete,start,end)).rejects.toThrow("linked_workout_history_unverified");
 });
 it("does not query recordings for a plan containing no completed sessions",async()=>{
  db.sessions.mockResolvedValueOnce([{...session,status:"pending"}]);
  const result=await loadActiveSchedule(athlete,start,end);
  expect(result.workoutBySession).toEqual({});
  expect(db.workouts).not.toHaveBeenCalled();
 });
 it("requires valid date range before reading private athlete data",async()=>{
  await expect(loadActiveSchedule(athlete,"2026-11-30","2026-11-23"))
   .rejects.toThrow("invalid_schedule_request");
  expect(db.plan).not.toHaveBeenCalled();
 });
});