import {describe,it,expect} from "vitest";
import {hasVerifiedStreams} from "../../lib/streamValidity";
import {isUsableTelemetry} from "../../../base44/shared/streamValidity";
import {describeWorkoutRecording,hasVerifiedHrCoverage,measuredChannelCoverage}
 from "../../lib/workoutRecordingEvidence";
import {sessionZoneDistribution,computeHrZoneDistribution}
 from "../../lib/workoutAnalytics";
const samples=(n=181,fn=i=>({heart_rate:140,power:180}))=>
 Array.from({length:n},(_,i)=>({time:i,...fn(i)}));
const session=(streams,extra={})=>({duration_seconds:180,streams,...extra});
describe("recording science across HR/power channels and originals",()=>{
 it("keeps browser and ingestion gates consistent for zero watts and impossible sensors",()=>{
  const cases=[
   {stream:samples(181,()=>({power:0})),valid:true},
   {stream:samples(181,()=>({heart_rate:999})),valid:false},
   {stream:samples(181,()=>({power:99999})),valid:false},
   {stream:samples(181,()=>({heart_rate:"140",power:"250"})),valid:false},
   {stream:samples(181,()=>({heart_rate:150})),valid:true},
   {stream:samples(181,()=>({power:180})),valid:true},
  ];
  for(const item of cases){
   expect(hasVerifiedStreams(session(item.stream))).toBe(item.valid);
   expect(isUsableTelemetry(item.stream,180)).toBe(item.valid);
  }
 });
 it("accepts usable cycling power without inventing any heart-rate zones",()=>{
  const s=session(samples(181,()=>({power:200})));
  expect(hasVerifiedStreams(s)).toBe(true);
  expect(hasVerifiedHrCoverage(s)).toBe(false);
  expect(measuredChannelCoverage(s,"power")).toMatchObject({percent:100,seconds:180});
  expect(sessionZoneDistribution(s,{resting_hr:55,max_heart_rate:185}).method).toBe("none");
  expect(computeHrZoneDistribution(s,185).every(z=>z.pct===0)).toBe(true);
  expect(describeWorkoutRecording(s)).toMatchObject({
   state:"inline_usable",hrZonesEligible:false,hrCoverage:0,powerCoverage:100,
   originalVerified:false,
  });
 });
 it("surfaces ingestion-reported cycling power coverage without claiming archive readback",()=>{
  const s={sport:"cycling",duration_seconds:3600,avg_power:220,power_coverage_pct:94.5};
  const state=describeWorkoutRecording(s);
  expect(state).toMatchObject({
   state:"summary_only",label:"Summary with power-channel coverage metadata",powerCoverage:95,powerCoverageSource:"ingestion_metadata",
   originalVerified:false,hrZonesEligible:false,
  });
  expect(state.notes.join(" ")).toMatch(/ingestion-reported power-channel coverage: 95%/i);
  expect(state.notes.join(" ")).toMatch(/archive readback is a separate check/);
 });
 it("does not infer power coverage from average watts or invalid metadata",()=>{
  const s={sport:"cycling",duration_seconds:3600,avg_power:220,power_coverage_pct:120};
  const state=describeWorkoutRecording(s);
  expect(state.powerCoverage).toBeNull();
  expect(state.powerCoverageSource).toBe("unknown");
  expect(state.notes.join(" ")).toMatch(/average watts alone do not prove/i);
 });
 it("allows HR zones from near-complete genuine HR samples with valid athlete zone anchors",()=>{
  const s=session(samples());
  expect(hasVerifiedHrCoverage(s)).toBe(true);
  expect(measuredChannelCoverage(s,"heart_rate")?.percent).toBe(100);
  const zones=sessionZoneDistribution(s,{resting_hr:50,max_heart_rate:185});
  expect(zones.method).toBe("stream");
  expect(zones.totalSeconds).toBe(180);
  expect(zones.zones.reduce((sum,z)=>sum+z.seconds,0)).toBe(180);
 });
 it("withholds HR zones when coverage is below 80 percent despite dense power",()=>{
  const s=session(samples(181,i=>({power:170,heart_rate:i<60?135:null})));
  expect(hasVerifiedStreams(s)).toBe(true);
  expect(hasVerifiedHrCoverage(s)).toBe(false);
  expect(sessionZoneDistribution(s,{resting_hr:60,max_heart_rate:190}).method).toBe("none");
 });
 it("never bridges missing intervals or reproduces historical sparse HR as if measured",()=>{
  const s=session(samples(181,i=>({power:100,heart_rate:i%5===0?140:null})));
  expect(sessionZoneDistribution(s,{}).method).toBe("none");
  const bad=session(samples());
  bad.streams[70].time=999;
  expect(hasVerifiedStreams(bad)).toBe(false);
  expect(measuredChannelCoverage(bad,"heart_rate")).toBeNull();
 });
 it("rejects old capped 3600 samples from a longer session",()=>{
  const s={duration_seconds:5040,streams:samples(3600)};
  expect(describeWorkoutRecording(s)).toMatchObject({
   state:"partial_inline",hrZonesEligible:false,elapsedCoverage:71,
  });
 });
 it("never equates an archive hash or verified inline samples with archive readback",()=>{
  const s=session(samples(),{original_recording_sha256:"a".repeat(64)});
  expect(describeWorkoutRecording(s)).toMatchObject({
   state:"inline_usable",originalVerified:false,hasArchiveReference:true,
  });
  expect(describeWorkoutRecording(s,{archivedReadback:true})).toMatchObject({
   state:"verified_original",originalVerified:true,
  });
 });
 it("withholds zones when the athlete HR anchors are missing and no saved bounds exist",()=>{
  const s=session(samples());
  expect(sessionZoneDistribution(s,{}).method).toBe("none");
  expect(sessionZoneDistribution(s,{resting_hr:65}).method).toBe("none");
  const persisted={...s,zone_method:"stream",zone_seconds:[180,0,0,0,0],
    zone_bounds_bpm:[110,120,130,140,150,190]};
  expect(sessionZoneDistribution(persisted,{})).toMatchObject({
    method:"stream",totalSeconds:180,bounds:persisted.zone_bounds_bpm,
  });
 });
 it("rejects invalid cached zone seconds and falls back to actual HR telemetry",()=>{
  const s=session(samples(),{zone_method:"stream",zone_seconds:[1000,0,0,0,0]});
  const result=sessionZoneDistribution(s,{resting_hr:60,max_heart_rate:190});
  expect(result.method).toBe("stream");
  expect(result.totalSeconds).toBe(180);
  expect(result.totalSeconds).not.toBe(1000);
 });
});