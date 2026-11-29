import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import moment from "moment";
import TodaySessionCard from "../TodaySessionCard";

const signals = vi.hoisted(() => ({
  telemetry: [],
  injury: { level: "none", loading: false, unavailable: false },
}));
vi.mock("@/context/FitnessContext", () => ({
  useFitness: () => ({ biometricTelemetry: signals.telemetry, dailyMetrics: [] }),
}));
vi.mock("@/hooks/useCoachInjurySignal", () => ({
  useCoachInjurySignal: () => signals.injury,
}));

const athlete = { id: "athlete-1" };
const emptySchedule = { plan: null, sessions: [], workoutBySession: {} };
const plan = { id: "plan-1" };

function showSchedule(schedule) {
  render(
    <MemoryRouter><TodaySessionCard athlete={athlete} schedule={schedule} /></MemoryRouter>,
  );
}

beforeEach(() => {
  signals.telemetry = [];
  signals.injury = { level: "none", loading: false, unavailable: false };
});
afterEach(cleanup);

it("directs athletes without an active plan to training plans", () => {
  showSchedule(emptySchedule);
  expect(screen.getByText("No active training plan yet.")).toBeTruthy();
  expect(screen.queryByText("Rest Day")).toBeNull();
  expect(screen.getByRole("link", { name: "Open training plans" }).getAttribute("href")).toBe("/plan");
});

it("shows a rest day for an active plan with no session scheduled today", () => {
  showSchedule({ ...emptySchedule, plan });
  expect(screen.getByText("Rest Day")).toBeTruthy();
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

it("does not turn an undated HRV sample into an automatic recovery alert", () => {
  const date = moment().format("YYYY-MM-DD");
  signals.telemetry = [
    {date:"2020-01-01",hrv_ms:20,recovery_source:"garmin"},
    {date:"2020-01-02",hrv_ms:80,recovery_source:"garmin"},
    {date:"2020-01-03",hrv_ms:82,recovery_source:"garmin"},
    {date:"2020-01-04",hrv_ms:79,recovery_source:"garmin"},
    {date:"2020-01-05",hrv_ms:81,recovery_source:"garmin"},
  ];
  showSchedule({...emptySchedule,plan,sessions:[{
    id:"run",date,sport:"running",status:"pending",prescribed_duration_minutes:35,
  }]});
  expect(screen.queryByText(/Recovery Alert/)).toBeNull();
  expect(screen.queryByText(/HRV is notably below baseline/)).toBeNull();
  expect(screen.getByText(/record your perceived effort and how you felt/i)).toBeTruthy();
});
it("a coach hold does not automatically allow cross-training or running", () => {
  const date = moment().format("YYYY-MM-DD");
  signals.injury = {level:"hold",loading:false,unavailable:false,
    summary:"Running paused following coach discussion",evidence:[],clearing:false};
  showSchedule({...emptySchedule,plan,sessions:[{
    id:"run",date,sport:"running",status:"pending",prescribed_duration_minutes:35,
  }]});
  expect(screen.getByText(/cross-training is not automatically cleared/i)).toBeTruthy();
  expect(screen.queryByText(/rest or very easy cross-training until you're cleared/i)).toBeNull();
  expect(screen.queryByText(/Readiness is high/)).toBeNull();
});

it("does not present running targets as executable when coach status cannot load", () => {
  const date = moment().format("YYYY-MM-DD");
  signals.injury = { level:"none", loading:false, unavailable:true, reload:vi.fn() };
  showSchedule({...emptySchedule,plan,sessions:[{
    id:"run",date,sport:"running",status:"pending",
    prescribed_duration_minutes:50,prescribed_intensity_zone:"Z4",
  }]});
  expect(screen.getByText(/Coaching status unavailable/)).toBeTruthy();
  expect(screen.queryByRole("heading", {name:"running"})).toBeNull();
  expect(screen.getByText(/not a clearance/i)).toBeTruthy();
});

it.each(["trail_running","treadmill_running"])("running hold also pauses %s", sport => {
  const date=moment().format("YYYY-MM-DD");
  signals.injury={level:"hold",loading:false,unavailable:false,
    summary:"Running paused",evidence:[],clearing:false};
  showSchedule({...emptySchedule,plan,sessions:[{
    id:"held",date,sport,status:"pending",prescribed_duration_minutes:25,
  }]});
  expect(screen.getByText(/cross-training is not automatically cleared/i)).toBeTruthy();
  expect(screen.queryByRole("heading",{name:sport})).toBeNull();
});
