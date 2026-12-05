import React from "react";
import {afterEach,describe,it,expect} from "vitest";
import {render,screen,cleanup} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import moment from "moment";
import HomeTrainingWeek from "../HomeTrainingWeek";
const date=i=>moment().add(i,"days").format("YYYY-MM-DD");
const plan={id:"p1"};
const session=(id,offset,sport="running",status="pending")=>({
 id,date:date(offset),sport,status,training_plan_id:"p1",prescribed_duration_minutes:30,
});
const mount=schedule=>render(<MemoryRouter><HomeTrainingWeek schedule={schedule}/></MemoryRouter>);
afterEach(cleanup);
describe("Home's seven-day planning experience",()=>{
 it("shows real saved sessions and links every day to the corresponding calendar date",()=>{
  mount({plan,sessions:[session("run",0),session("swim",0,"swimming","completed"),session("bike",3,"cycling")],workoutBySession:{}});
  expect(screen.getByRole("heading",{name:"Coming up"})).toBeTruthy();
  expect(screen.getAllByText("3").length).toBeGreaterThan(0);
  const first=screen.getByRole("link",{name:new RegExp(moment().format("dddd D MMMM"))});
  expect(first.getAttribute("href")).toBe(`/calendar?date=${date(0)}`);
  expect(screen.getByRole("link",{name:"Full calendar"}).getAttribute("href")).toBe("/calendar");
  expect(screen.getByText(/An unscheduled day is not necessarily a prescribed rest day/)).toBeTruthy();
  expect(screen.getByRole("group",{name:"Upcoming planned sessions"})).toBeTruthy();
 });
 it("shows no plan as a genuine state rather than an empty seven-day calendar",()=>{
  mount({plan:null,sessions:[]});
  expect(screen.getByText("No active training plan yet.")).toBeTruthy();
  expect(screen.getByRole("link",{name:"Review training plans"}).getAttribute("href")).toBe("/plan");
 });
 it("does not invent a blank training week when the schedule source is unavailable",()=>{
  mount(null);
  expect(screen.getByRole("status").textContent).toMatch(/could not be verified/);
  expect(screen.queryByLabelText("Next seven days of planned training")).toBeNull();
 });
});
