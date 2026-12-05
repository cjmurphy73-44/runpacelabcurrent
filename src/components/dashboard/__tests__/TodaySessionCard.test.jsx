import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import moment from "moment";
import TodaySessionCard from "../TodaySessionCard";

vi.mock("@/context/FitnessContext", () => ({
  useFitness: () => ({ biometricTelemetry: [], dailyMetrics: [] }),
}));
vi.mock("@/hooks/useCoachInjurySignal", () => ({ useCoachInjurySignal: () => mocks.injury }));

const mocks = vi.hoisted(() => ({ injury: { level: "none", loading: false } }));

const athlete = { id: "athlete-1" };
const emptySchedule = { plan: null, sessions: [], workoutBySession: {} };
const plan = { id: "plan-1" };

function showSchedule(schedule) {
  render(
    <MemoryRouter><TodaySessionCard athlete={athlete} schedule={schedule} /></MemoryRouter>,
  );
}

afterEach(() => { cleanup(); mocks.injury = { level: "none", loading: false }; });

it("directs athletes without an active plan to training plans", () => {
  showSchedule(emptySchedule);
  expect(screen.getByText("No active training plan yet.")).toBeTruthy();
  expect(screen.queryByText("Rest Day")).toBeNull();
  expect(screen.getByRole("link", { name: "Open training plans" }).getAttribute("href")).toBe("/plan");
});

it("does not mislabel a missing session as a prescribed rest day", () => {
  showSchedule({ ...emptySchedule, plan });
  expect(screen.getByText("No session scheduled")).toBeTruthy();
  expect(screen.getByText(/does not confirm a prescribed rest day/i)).toBeTruthy();
  expect(screen.queryByText("Planned rest")).toBeNull();
});
it("reports planned rest only when explicitly saved in the active plan",()=>{
  showSchedule({...emptySchedule,plan,sessions:[{
    id:"rest-1",date:moment().format("YYYY-MM-DD"),
    sport:"rest",session_type:"rest",status:"pending",
  }]});
  expect(screen.getByText("Planned rest")).toBeTruthy();
  expect(screen.getByText(/explicitly schedules rest today/i)).toBeTruthy();
});

it("shows an uncluttered running prescription and a clear plan action on mobile",()=>{
  const date=moment().format("YYYY-MM-DD");
  showSchedule({...emptySchedule,plan:{...plan,pace_zones:[{
    zone:"zone_1",pace_range:"6:00–6:30 /km (9:40–10:30 /mi)",
    hr_range:"under 145 bpm",
  }]},sessions:[{id:"run-1",date,sport:"running",status:"pending",
    prescribed_duration_minutes:25,prescribed_intensity_zone:"zone_1"}]});
  expect(screen.getByRole("link",{name:"View session plan"}).getAttribute("href")).toBe("/plan");
  expect(screen.getByText("6:00–6:30 /km")).toBeTruthy();
  expect(screen.getByText(/Alternative pace units: 9:40–10:30 \/mi/)).toBeTruthy();
  expect(screen.getByText("Target pace")).toBeTruthy();
  expect(screen.getByText("Duration")).toBeTruthy();
});
it("treats a named return-phase prescription as a description instead of a numbered zone",()=>{
 const date=moment().format("YYYY-MM-DD");
 showSchedule({...emptySchedule,plan,sessions:[{
  id:"return",date,sport:"running",status:"pending",
  prescribed_duration_minutes:25,
  prescribed_intensity_zone:"Walk-Run Jog (Return Phase)",
 }]});
 expect(screen.getByText("Walk-Run Jog (Return Phase)")).toBeTruthy();
 expect(screen.queryByText(/Zone 1/)).toBeNull();
 expect(screen.getByRole("heading",{name:"Today’s session"})).toBeTruthy();
 expect(screen.getByRole("link",{name:"Week view"}).getAttribute("href")).toBe("/calendar");
});
it("presents a saved warm-up, intervals and cooldown without invented repeats",()=>{
 const date=moment().format("YYYY-MM-DD");
 showSchedule({...emptySchedule,plan,sessions:[{
  id:"planned",date,sport:"running",status:"pending",
  prescribed_duration_minutes:15,
  structured_steps:[
   {type:"warmup",duration_seconds:300,description:"Start gently"},
   {type:"interval",duration_seconds:60,description:"Jog comfortably"},
   {type:"recovery",duration_seconds:60,description:"Walk"},
   {type:"cooldown",duration_seconds:300,description:"Easy walk"},
  ],
 }]});
 expect(screen.getByRole("region",{name:"Saved session structure"})).toBeTruthy();
 expect(screen.getByText("Warm-up")).toBeTruthy();
 expect(screen.getByText("Jog comfortably")).toBeTruthy();
 expect(screen.getByText("Easy walk")).toBeTruthy();
 expect(screen.queryByText(/repeat 10 times/i)).toBeNull();
});
it("leads with the pending session and links to the full multi-sport schedule", () => {
  const date = moment().format("YYYY-MM-DD");
  showSchedule({
    ...emptySchedule, plan,
    sessions: [
      { id: "done", date, sport: "cycling", status: "completed", prescribed_duration_minutes: 30 },
      { id: "next", date, sport: "running", status: "pending", prescribed_duration_minutes: 20 },
    ],
  });
  expect(screen.getByRole("heading", { name: "running" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "View all 2 sessions in Calendar" }).getAttribute("href")).toBe("/calendar");
});

it.each([
  ["trail_running", {level:"hold",loading:false}],
  ["treadmill_running", {level:"none",loading:false,unavailable:true}],
  ["running", {level:"none",loading:true}],
])("withholds %s targets during a restriction or uncertain coach status", (sport, injury) => {
  mocks.injury = injury;
  showSchedule({...emptySchedule, plan, sessions: [{
    id:"run", date:moment().format("YYYY-MM-DD"), sport, status:"pending",
    prescribed_intensity_zone:"z2", prescribed_duration_minutes:47,
  }]});
  expect(screen.queryByText("47 min")).toBeNull();
  expect(screen.queryByRole("link",{name:"View session plan"})).toBeNull();
  if (injury.loading || injury.unavailable) {
    expect(screen.getByText(/running restrictions could not be verified/i)).toBeTruthy();
  }
});
