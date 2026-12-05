import React from "react";
import {afterEach,describe,it,expect} from "vitest";
import {render,screen,cleanup} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {explainWorkoutReview} from "../../lib/workoutReviewNarrative";
import WorkoutReviewLead from "../workout/WorkoutReviewLead";
afterEach(cleanup);
const show=workout=>render(<MemoryRouter><WorkoutReviewLead workout={workout}/></MemoryRouter>);
describe("Workout Review 2.0 sport-aware headline metrics and source quality",()=>{
 it("uses actual saved running distance and duration without claiming physiological improvement",()=>{
  const workout={sport:"running",duration_seconds:3000,distance_km:10,
    avg_hr:144,session_trimp:80,load_source:"summary"};
  const result=explainWorkoutReview(workout);
  expect(result.tiles).toMatchObject([{label:"Time",value:"50 min"},{label:"Distance",value:"10 km"},
    {label:"Avg pace"}]);
  expect(result.observation).toContain("not proof of a change in fitness");
  expect(result.loadStatement).toContain("estimated from summary");
  show(workout);
  expect(screen.getByRole("heading",{name:"What your workout shows"})).toBeTruthy();
  expect(screen.getByText("50 min")).toBeTruthy();
  expect(screen.getByText(/not proof of a change in fitness/)).toBeTruthy();
  expect(screen.getByRole("link",{name:/Review recording/}).getAttribute("href")).toBe("#recording");
  expect(screen.getByRole("link",{name:/Coach interpretation/}).getAttribute("href")).toBe("#coach-insight");
 });
 it("uses cycling speed, not running pace",()=>{
  const result=explainWorkoutReview({sport:"cycling",duration_seconds:3600,distance_km:30});
  expect(result.tiles[2].label).toBe("Avg speed");
  expect(result.tiles[2].value).toMatch(/km\/h/);
  expect(result.tiles[2].value).not.toMatch(/\/km/);
 });
 it("uses swimming's sport-specific pace instead of km/h",()=>{
  const result=explainWorkoutReview({sport:"swimming",duration_seconds:1800,distance_km:1.5});
  expect(result.tiles[2].label).toBe("Avg pace");
  expect(result.tiles[2].value).toMatch(/100m|100 m/);
 });
 it("withholds fabricated pace or load when saved measurements are missing",()=>{
  const result=explainWorkoutReview({sport:"running",session_trimp:null,
    duration_minutes:null,distance_km:null});
  expect(result.hasMeasurements).toBe(false);
  expect(result.tiles.every(t=>t.value==="Not recorded")).toBe(true);
  expect(result.observation).toContain("limited summary measurements");
  expect(result.loadStatement).toContain("No verified training-load amount");
 });
 it("does not treat a source hash or impossible duration as verified data",()=>{
  const result=explainWorkoutReview({sport:"cycling",duration_seconds:Infinity,
    distance_km:10,original_recording_sha256:"a".repeat(64)});
  expect(result.tiles[0].value).toBe("Not recorded");
  expect(result.quality).toBe("unverified_original");
  expect(result.observation).not.toMatch(/fitness improved/i);
 });
 it("calls an archived original verified only after a successful readback",()=>{
  const session={sport:"cycling",duration_seconds:180,
    original_recording_sha256:"a".repeat(64)};
  expect(explainWorkoutReview(session).quality).toBe("unverified_original");
  expect(explainWorkoutReview(session,{verifiedOriginal:true})).toMatchObject({
    quality:"verified_original",recordingLabel:"Original recording verified for this session",
  });
  render(<MemoryRouter><WorkoutReviewLead workout={session} verifiedOriginal /></MemoryRouter>);
  expect(screen.getByText("Original recording verified for this session")).toBeTruthy();
 });
 it("explicitly labels summary load as modelled, not measured adaptation",()=>{
  const result=explainWorkoutReview({sport:"cycling",duration_minutes:65,
    session_trimp:110,load_source:"summary"});
  expect(result.loadStatement).toContain("110 TRIMP");
  expect(result.loadStatement).toContain("modelled load");
 });
});
