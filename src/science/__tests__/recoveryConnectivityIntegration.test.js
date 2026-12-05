import {beforeEach,describe,it,expect,vi} from "vitest";
import {saveDailyRecovery} from "../../lib/saveDailyRecovery";
const m=vi.hoisted(()=>({invoke:vi.fn(),invalidate:vi.fn(),remove:vi.fn()}));
vi.mock("@/api/base44Client",()=>({base44:{functions:{invoke:m.invoke}}}));
vi.mock("@/lib/query-client",()=>({queryClientInstance:{
 invalidateQueries:m.invalidate,removeQueries:m.remove,
}}));
beforeEach(()=>{
 m.invoke.mockReset();m.invalidate.mockReset().mockResolvedValue(undefined);
 m.remove.mockReset();
});
const rows=(n)=>Array.from({length:n},(_,i)=>({date:"2026-11-29",hrv:50+i}));
describe("saved recovery communicates with the entire athlete evidence graph",()=>{
 it("refreshes actual FitnessContext keys, science, weekly plan and schedule after a successful save",async()=>{
   m.invoke.mockResolvedValueOnce({data:{created:1,updated:0}});
   const outcome=await saveDailyRecovery("owner-athlete",rows(1));
   expect(outcome).toEqual({created:1,updated:0});
   expect(m.invalidate.mock.calls.map(([v])=>v.queryKey)).toEqual([
      ["athlete-understanding-readonly-v5"],["workout-history"],["workouts"],
      ["daily-metrics"],["dailyMetrics"],["workoutSessions"],
      ["weekly-volume-v2"],["active-schedule"],
      ["personal-record-history-v2"],["analytics-evidence-v5"],["workout-comparable-history-v1"],
   ]);
   expect(m.remove).toHaveBeenCalledWith({queryKey:["coach-briefing-v2"]});
   expect(m.invoke).toHaveBeenCalledWith("saveDailyRecovery",{
      athlete_id:"owner-athlete",records:rows(1),
   });
 });
 it("never triggers downstream reads when the first write fails",async()=>{
   m.invoke.mockRejectedValueOnce(new Error("storage unavailable"));
   await expect(saveDailyRecovery("owner-athlete",rows(1))).rejects.toThrow("storage unavailable");
   expect(m.invalidate).not.toHaveBeenCalled();
 });
 it("still refreshes partial successfully saved batches if a later batch fails",async()=>{
   m.invoke.mockResolvedValueOnce({data:{created:100,updated:0}})
      .mockRejectedValueOnce(new Error("second batch unavailable"));
   await expect(saveDailyRecovery("owner-athlete",rows(101)))
      .rejects.toThrow("second batch unavailable");
   expect(m.invalidate).toHaveBeenCalled();
   expect(m.invoke).toHaveBeenCalledTimes(2);
 });
 it("refuses unverified persisted counts before telling the athlete a write succeeded",async()=>{
   m.invoke.mockResolvedValueOnce({data:{created:4,updated:0}});
   await expect(saveDailyRecovery("owner-athlete",rows(1)))
     .rejects.toThrow("Could not confirm");
   expect(m.invalidate).not.toHaveBeenCalled();
 });
 it("never sends private journal content or coach identity in normal recovery payload",async()=>{
   m.invoke.mockResolvedValueOnce({data:{created:0,updated:1}});
   await saveDailyRecovery("owner-athlete",[{date:"2026-11-29",sleep_score:80}]);
   const payload=JSON.stringify(m.invoke.mock.calls);
   expect(payload).not.toMatch(/AthleteHealthJournal|menstrual|coach_access/);
 });
});
