import React from "react";
import {describe,it,expect} from "vitest";
import {render,screen,cleanup} from "@testing-library/react";
import {afterEach} from "vitest";
import DashboardGreeting from "../DashboardGreeting";
afterEach(cleanup);
describe("athlete home modelled-load clarity",()=>{
 it("never describes CTL as direct fitness or TSB as measured form",()=>{
  render(<DashboardGreeting athlete={{first_name:"Alex",current_ctl:42,current_tsb:-5}}/>);
  expect(screen.getByText("Chronic load")).toBeTruthy();
  expect(screen.getByText("Training balance")).toBeTruthy();
  expect(screen.getByText(/Modelled load, not measured fitness or readiness/)).toBeTruthy();
  expect(screen.queryByText("Fitness")).toBeNull();
  expect(screen.queryByText("Form")).toBeNull();
 });
 it("does not fabricate physiological load when unavailable",()=>{
  render(<DashboardGreeting athlete={{first_name:"Sam"}}/>);
  expect(screen.queryByText("Chronic load")).toBeNull();
  expect(screen.queryByText("Training balance")).toBeNull();
 });
});