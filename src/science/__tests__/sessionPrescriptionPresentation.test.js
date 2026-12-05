import {describe,it,expect} from "vitest";
import {compareCompletedPrescription,presentSavedSteps,presentSessionTitle,presentSavedTargets} from "../../lib/sessionPrescriptionPresentation";

describe("athlete-facing planned session explanations",()=>{
 it("uses the exact saved structured steps without generating extra intervals",()=>{
  const result=presentSavedSteps({structured_steps:[
   {type:"warmup",duration_seconds:600,description:"Easy warm-up"},
   {type:"interval",duration_seconds:60,description:"Jog"},
   {type:"recovery",duration_seconds:60,description:"Walk"},
   {type:"cooldown",duration_seconds:300},
  ]});
  expect(result.state).toBe("available");
  expect(result.steps).toHaveLength(4);
  expect(result.steps.map(s=>s.duration)).toEqual(["10 min","1 min","1 min","5 min"]);
  expect(result.steps[1]).toMatchObject({name:"Work interval",description:"Jog"});
 });
 it("shows saved target values and rejects malformed ranges",()=>{
  expect(presentSavedTargets({target_power:210,target_hr_low:130,target_hr_high:150})).toEqual([
   {label:"Target HR",value:"130–150 bpm"},{label:"Target power",value:"210 W"}]);
  expect(presentSavedTargets({target_power:0,target_hr_low:160,target_hr_high:140})).toEqual([]);
  expect(presentSavedSteps({structured_steps:[{type:"interval",duration_seconds:60,target_pace_sec_per_km:300}]}).steps[0].targets)
   .toEqual([{label:"Target pace",value:"5:00 /km"}]);
 });
 it("does not invent steps from free-text session names",()=>{
  expect(presentSavedSteps({prescribed_intensity_zone:"Walk-Run Jog (Return Phase)"})).toMatchObject({
   state:"not_recorded",steps:[],
  });
  expect(presentSessionTitle({sport:"running",prescribed_intensity_zone:"Walk-Run Jog (Return Phase)"}))
   .toBe("Walk-Run Jog (Return Phase)");
  expect(presentSessionTitle({sport:"running",prescribed_intensity_zone:"zone_1"})).toBe("running");
 });
 it("withholds malformed or implausible structured steps",()=>{
  for(const step of [
   {type:"interval",duration_seconds:-12},
   {type:"interval",duration_seconds:Infinity},
   {type:"unknown",duration_seconds:90},
   {type:"main",duration_seconds:90,description:"x".repeat(501)},
  ]){
   expect(presentSavedSteps({structured_steps:[step]}).state).toBe("unavailable");
  }
 });
});

describe("linked workout execution", () => {
  const session = {
    id: "session", athlete_id: "athlete", completed_workout_id: "workout",
    sport: "cycling", prescribed_duration_minutes: 3,
    target_hr_low: 130, target_hr_high: 160, target_power: 215,
  };
  const workout = {
    id: "workout", athlete_id: "athlete", training_plan_session_id: "session",
    sport: "cycling", duration_seconds: 120, duration_minutes: 99, avg_hr: 150, avg_power: 220,
  };
  it("uses saved duration and withholds summary-only intensity", () => {
    expect(compareCompletedPrescription(session, workout)).toMatchObject({
      plannedMinutes: 3, recordedMinutes: 2, differenceMinutes: -1,
      comparisons: [{label: "Heart rate", recorded: null}, {label: "Power", recorded: null}],
    });
  });
  it("rejects conflicting links and a different athlete", () => {
    expect(compareCompletedPrescription({...session, completed_workout_id: "other"}, workout)).toBeNull();
    expect(compareCompletedPrescription(session, {...workout, athlete_id: "other"})).toBeNull();
    expect(compareCompletedPrescription(session, {...workout, training_plan_session_id: "other"})).toBeNull();
  });
  it("keeps duration evidence independent of a sport mismatch", () => {
    expect(compareCompletedPrescription(session, {...workout, sport: "running"})).toMatchObject({
      recordedMinutes: 2, sameSport: false, comparisons: [],
    });
  });
  it("shows saved power averages with adequate samples even without heart rate", () => {
    const streams = Array.from({length: 121}, (_, time) => ({time, power: 220}));
    expect(compareCompletedPrescription(session, {...workout, streams}).comparisons).toEqual([
      {label: "Heart rate", target: "130–160 bpm", recorded: null},
      {label: "Power", target: "215 W", recorded: "220 W average"},
    ]);
  });
});
