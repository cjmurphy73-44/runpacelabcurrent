import React from "react";
import {describe,it,expect} from "vitest";
import {render,screen,cleanup} from "@testing-library/react";
import {afterEach} from "vitest";
import {MemoryRouter} from "react-router-dom";
import RecentWorkouts from "../RecentWorkouts";
afterEach(cleanup);
const mount=workouts=>render(<MemoryRouter><RecentWorkouts workouts={workouts}/></MemoryRouter>);
describe("recent workouts actually explain recorded sport metrics",()=>{
 it("uses running /km, cycling km/h and swimming /100m, without invented zones",()=>{
  mount([
   {id:"run1",date:"2026-11-30",sport:"running",distance_km:10,duration_minutes:50},
   {id:"ride1",date:"2026-11-29",sport:"cycling",distance_km:30,duration_minutes:60},
   {id:"swim1",date:"2026-11-28",sport:"swimming",distance_km:0.8,duration_minutes:20},
  ]);
  expect(screen.getByText("5:00 /km")).toBeTruthy();
  expect(screen.getByText("30.0 km/h")).toBeTruthy();
  expect(screen.getByText("2:30 /100m")).toBeTruthy();
  expect(screen.getByText(/800 m/)).toBeTruthy();
  expect(screen.queryByText(/fitness improved|zone 5/i)).toBeNull();
 });
 it("honestly withholds averages and load when a workout lacks source fields",()=>{
  mount([{id:"missing",date:"2026-11-30",sport:"strength"}]);
  expect(screen.getByText("Recorded details unavailable")).toBeTruthy();
  expect(screen.getByText("Load unavailable")).toBeTruthy();
  expect(screen.queryByText(/Avg pace/)).toBeNull();
 });
 it("encodes workout identifiers for safe navigation and keeps a history link",()=>{
  mount([{id:"unsafe?x=1",date:"2026-11-30",sport:"cycling",distance_km:10,duration_minutes:20}]);
  const link=screen.getByRole("link",{name:/Bike/});
  expect(link.getAttribute("href")).toBe("/workouts/unsafe%3Fx%3D1");
  expect(screen.getByRole("link",{name:/View all workouts/}).getAttribute("href")).toBe("/workouts");
 });
});
