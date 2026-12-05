import React from "react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
const model=vi.hoisted(()=>({state:vi.fn(),retry:vi.fn()}));
vi.mock("@/context/FitnessContext",()=>({useFitness:()=>model.state()}));
import FitnessSourceNotice from "../FitnessSourceNotice";
beforeEach(()=>{model.retry.mockReset();model.state.mockReset();});
afterEach(cleanup);
describe("Home connection failure is not a zero-workout claim",()=>{
 it("shows no warning when both owner-scoped queries are healthy",()=>{
  model.state.mockReturnValue({dataUnavailable:false});
  render(<FitnessSourceNotice/>);
  expect(screen.queryByLabelText("Training data connection status")).toBeNull();
 });
 it("identifies a recovery-only outage and offers retry",()=>{
  model.state.mockReturnValue({dataUnavailable:true,metricsUnavailable:true,
    sessionsUnavailable:false,reload:model.retry});
  render(<FitnessSourceNotice/>);
  expect(screen.getByText(/Recovery measurements need refreshing/)).toBeTruthy();
  expect(screen.getByText(/No missing readings have been interpreted as zero or rest/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Retry data"}));
  expect(model.retry).toHaveBeenCalledOnce();
 });
 it("identifies workout-only or combined outage without raw backend errors",()=>{
  model.state.mockReturnValue({dataUnavailable:true,metricsUnavailable:false,
    sessionsUnavailable:true,reload:model.retry});
  const {rerender}=render(<FitnessSourceNotice/>);
  expect(screen.getByText(/Workout history needs refreshing/)).toBeTruthy();
  model.state.mockReturnValue({dataUnavailable:true,metricsUnavailable:true,
    sessionsUnavailable:true,reload:model.retry});
  rerender(<FitnessSourceNotice/>);
  expect(screen.getByText(/Workout and recovery data need refreshing/)).toBeTruthy();
 });
});
