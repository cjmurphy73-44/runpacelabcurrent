import {describe,it,expect} from "vitest";
import {findDistancePBs,findPeakOutputs,formatPace} from "../../lib/personalBests";
const run=(extra={})=>({id:"one",athlete_id:"owner",sport:"running",
 date:"2026-11-29",duration_seconds:1500,distance_km:5,...extra});
const recording=(n,sec=1,speed=4)=>Array.from({length:n},(_,i)=>({
 time:i*sec,distance:i*sec*speed,power:210,speed,
}));
describe("source-bounded personal distance bests",()=>{
 it("allows an exact whole-session 5K without claiming a timestamped sub-split",()=>{
  const result=findDistancePBs([run()],"running");
  expect(result["5k"]).toMatchObject({fromSplit:false,source:"whole_session_summary"});
  expect(result["5k"].timeMinutes).toBe(25);
  expect(result["10k"]).toBeNull();
 });
 it("rejects broadly matched distances, missing duration, and implausible paces",()=>{
  expect(findDistancePBs([run({distance_km:5.23})])["5k"]).toBeNull();
  expect(findDistancePBs([run({duration_seconds:0,duration_minutes:0})])["5k"]).toBeNull();
  expect(findDistancePBs([run({duration_seconds:90})])["5k"]).toBeNull();
 });
 it("does not turn stream-array position or sparse time samples into a record",()=>{
  const noTime=recording(1501).map(({time,...p})=>p);
  const gapped=recording(301,10);
  expect(findDistancePBs([run({distance_km:7,streams:noTime})])["5k"]).toBeNull();
  expect(findDistancePBs([run({distance_km:7,duration_seconds:3000,streams:gapped})])["5k"]).toBeNull();
 });
 it("extracts a split only from a complete, dense, monotonic elapsed-time recording",()=>{
  const result=findDistancePBs([run({distance_km:6,duration_seconds:1500,
    streams:recording(1501)})])["5k"];
  expect(result).toMatchObject({fromSplit:true,source:"timestamped_recording"});
  expect(result.timeMinutes).toBeCloseTo(1250/60,5);
 });
 it("rejects implausible GPS jumps instead of turning them into record splits",()=>{
  const stream=recording(1501);
  stream[700].distance+=1000;
  expect(findDistancePBs([run({distance_km:7,streams:stream})])["5k"]).toBeNull();
 });
 it("preserves pace formatting across second rounding boundaries",()=>{
  expect(formatPace(4+59.8/60)).toBe("5:00 /km");
 });
});
describe("peak efforts require actual contiguous timestamped sensor measurements",()=>{
 it("keeps dense cycling power and running speed sport-specific",()=>{
  const cycling={...run({sport:"cycling",streams:recording(1501,1,8)})};
  const running=run({streams:recording(1501)});
  const result=findPeakOutputs([cycling,running]);
  expect(result.power["5min"].value).toBe(210);
  expect(result.pace["5min"].value).toBeCloseTo(1000/(4*60),5);
 });
 it("withholds peaks from sparse samples or missing timestamps",()=>{
  const sparse={...run({sport:"cycling",streams:recording(500,10)})};
  const noTime={...run({streams:recording(400).map(({time,...p})=>p)})};
  const result=findPeakOutputs([sparse,noTime]);
  expect(result.power["5min"]).toBeNull();
  expect(result.pace["5min"]).toBeNull();
 });
});
