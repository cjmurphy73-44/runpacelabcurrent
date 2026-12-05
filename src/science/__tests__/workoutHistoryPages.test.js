import {describe,it,expect} from "vitest";
import {historyDateRange,mergeHistoryPages,searchLoadedWorkouts} from "../../lib/workoutHistoryUtility";
const row=id=>({id,sport:"running",date:"2026-11-29"});
describe("workout history continuity",()=>{
 it("validates actual dates and exact inclusive boundaries",()=>{
  expect(historyDateRange("2026-02-30","")).toEqual({valid:false,range:null});
  expect(historyDateRange("2026-12-02","2026-11-01").valid).toBe(false);
  expect(historyDateRange("2026-11-01","2026-11-30").range).toEqual({$gte:"2026-11-01",$lte:"2026-11-30"});
 });
 it("accepts the lookahead as the first item of the next page",()=>{
  expect(mergeHistoryPages([[row("a"),row("b"),row("c")],[row("c"),row("d")]],2))
   .toEqual({rows:["a","b","c","d"].map(row),inconsistent:false});
 });
 it("withholds shifted pages and duplicated workouts",()=>{
  for(const next of [[row("d")],[row("c"),row("a")]]){
   expect(mergeHistoryPages([[row("a"),row("b"),row("c")],next],2))
    .toEqual({rows:[row("a"),row("b")],inconsistent:true});
  }
 });
 it("searches loaded sport labels and dates only",()=>{
  const rows=[row("run"),{...row("bike"),sport:"cycling"}];
  expect(searchLoadedWorkouts(rows,"Run 2026-11")).toEqual([rows[0]]);
  expect(searchLoadedWorkouts(rows,"Bike")).toEqual([rows[1]]);
 });
});
