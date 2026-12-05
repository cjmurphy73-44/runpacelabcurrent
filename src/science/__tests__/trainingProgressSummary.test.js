import {describe,it,expect} from "vitest";
import {summarizeAthleteProgress} from "../../lib/trainingProgressSummary";
const week=(age,minutes=120,days=2)=>({
 age,all:{minutes,days,sessions:days},
 running:{minutes:Math.round(minutes*0.25),days:1,sessions:1},
 cycling:{minutes:Math.round(minutes*0.75),days:days-1,sessions:days-1},
 swimming:{minutes:0,days:0,sessions:0},
 other:{minutes:0,days:0,sessions:0},
});
const base=()=>({state:"available",
 sourceQuality:"metadata_only",historyIncomplete:false,
 multisportTimeline:{
  weeks:Array.from({length:8},(_,age)=>week(age)),
  exclusions:{invalid_sessions:0,colliding_recordings:0,duplicate_row_ids:0,sessions_missing_source_identity:0},
 },
 sportComparisons:[],
});
describe("training progression is derived from validated saved history",()=>{
 it("reports four distinct recent weeks and recorded days, not assumed rest",()=>{
  const result=summarizeAthleteProgress(base());
  expect(result).toMatchObject({state:"available",sessions:8,recordedDays:8,
    recordedWeeks:4,minutes:480});
  expect(result.sports.map(x=>x.label)).toEqual(["Cycling","Running"]);
  expect(result.volumeComparison).toMatchObject({state:"descriptive",changePercent:0});
 });
 it("withholds progression when source identity or completeness are uncertain",()=>{
  for(const change of [
    x=>{x.historyIncomplete=true;},
    x=>{x.sourceQuality="conflict";},
    x=>{x.multisportTimeline.exclusions.colliding_recordings=1;},
  ]){
   const payload=base();change(payload);
   const result=summarizeAthleteProgress(payload);
   expect(result.volumeComparison.state).toBe("withheld");
   expect(result.historyAffected).toBe(true);
   expect(result.sessions).toBe(8);
  }
 });
 it("does not turn a sparse set of sessions into an inferred trend",()=>{
  const payload=base();
  payload.multisportTimeline.weeks=payload.multisportTimeline.weeks.map(w=>
    w.age===0||w.age===5?w:week(w.age,0,0));
  expect(summarizeAthleteProgress(payload).volumeComparison.state).toBe("withheld");
 });
 it("retains sport-specific units without interpreting them as fitness changes",()=>{
  const payload=base();
  payload.sportComparisons=[
   {sport:"running",older:2.5,recent:2.7,change:8,quality:"descriptive"},
   {sport:"cycling",older:190,recent:200,change:5.2,quality:"descriptive"},
   {sport:"swimming",older:120,recent:115,change:-4.2,quality:"descriptive"},
  ];
  const result=summarizeAthleteProgress(payload);
  expect(result.matched.map(x=>x.unit)).toEqual(["km/h","W","sec/100 m"]);
  expect(result.matched[0].recent).toBe("9.7");
  expect(result.matched[2].description).toMatch(/lower means faster/);
 });
 it("fails closed when the validated multi-sport timeline is missing",()=>{
  expect(summarizeAthleteProgress({state:"available"}).state).toBe("unavailable");
 });
});
