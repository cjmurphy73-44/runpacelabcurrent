import {describe,it,expect} from "vitest";
import {interpretDailyLoadCurve} from "../../lib/dailyLoadCurvePresentation";
const day="2026-11-30",owner="athlete-one";
const metric=(date,extra={})=>({date,athlete_id:owner,
 calculated_ctl:46,calculated_atl:54,calculated_tsb:-8,...extra});
describe("scientific load curve communicates honest data states",()=>{
 it("shows persisted CTL ATL TSB without claiming isolated workout impact",()=>{
  const result=interpretDailyLoadCurve([
   metric(day),metric("2026-11-29",{calculated_ctl:45,calculated_atl:52,calculated_tsb:-7}),
  ],owner,day);
  expect(result).toMatchObject({state:"available",
    current:{calculated_ctl:46,calculated_atl:54,calculated_tsb:-8},
    previous:{calculated_ctl:45,calculated_atl:52},
    kind:"modelled_training_load",notMedicalRecovery:true,
    workoutContribution:"not_attributable_from_daily_curve"});
 });
 it("never calls an older record yesterday's baseline",()=>{
  const result=interpretDailyLoadCurve([metric(day),metric("2026-11-27")],owner,day);
  expect(result).toMatchObject({state:"available",previous:null});
 });
 it("shows not calculated only after a real empty query rather than a read error",()=>{
  expect(interpretDailyLoadCurve([],owner,day)).toMatchObject({state:"not_calculated"});
  expect(interpretDailyLoadCurve(null,owner,day)).toMatchObject({state:"unavailable"});
 });
 it("refuses cross-owner or duplicate rows before showing modelled state",()=>{
  expect(interpretDailyLoadCurve([metric(day,{athlete_id:"foreign"})],owner,day).state)
    .toBe("unavailable");
  expect(interpretDailyLoadCurve([metric(day),metric(day)],owner,day)).toMatchObject({
   state:"unavailable",reason:"duplicate_daily_metrics"});
 });
 it("does not expose NaN or Infinity as measured load",()=>{
  expect(interpretDailyLoadCurve([metric(day,{calculated_ctl:NaN,
    calculated_atl:Infinity,calculated_tsb:null})],owner,day).state)
    .toBe("not_calculated");
 });
});
