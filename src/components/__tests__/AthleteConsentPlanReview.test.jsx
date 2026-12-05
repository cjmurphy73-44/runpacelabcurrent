import React from "react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
const mock=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock("@/api/base44Client",()=>({base44:{functions:{invoke:mock.invoke}}}));
import AthletePlanAdjustmentReview from "../trainingplan/AthletePlanAdjustmentReview";
afterEach(cleanup);
beforeEach(()=>mock.invoke.mockReset());
const show=()=>render(<AthletePlanAdjustmentReview athleteId="owner-athlete" reflectionWorkoutId="workout-one"/>);
describe("athlete-controlled reflection to plan-review preview",()=>{
 it("does not send the saved RPE unless the athlete actively opts in",async()=>{
  mock.invoke.mockResolvedValue({data:{success:true,mode:"preview",approval_available:false,proposed:[],summary:"No supported adjustments"}});
  show();
  fireEvent.click(screen.getByRole("button",{name:"Get coaching suggestions"}));
  await waitFor(()=>expect(mock.invoke).toHaveBeenCalledWith("requestMicroadjustment",{
    athlete_id:"owner-athlete",mode:"preview",
  }));
  expect(screen.getByText(/Approval is not configured/)).toBeTruthy();
 });
 it("uses only a one-time RPE consent and cannot approve changes",async()=>{
  mock.invoke.mockResolvedValue({data:{success:true,mode:"preview",
   reflection_rpe_included:true,reflection_notes_excluded:true,
   approval_available:false,proposed:[],summary:"Review upcoming schedule"}});
  show();
  fireEvent.click(screen.getByRole("checkbox",{name:/Include my saved effort rating/}));
  fireEvent.click(screen.getByRole("button",{name:"Get coaching suggestions"}));
  await waitFor(()=>expect(mock.invoke).toHaveBeenCalledWith("requestMicroadjustment",{
    athlete_id:"owner-athlete",mode:"preview",
    reflection_workout_id:"workout-one",consent_to_rpe:true,
  }));
  expect(await screen.findByText(/saved effort rating was included/)).toBeTruthy();
  expect(screen.getByRole("button",{name:/Approve/}).hasAttribute("disabled")).toBe(true);
 });
 it("fails visibly rather than showing a response that did not confirm RPE inclusion",async()=>{
  mock.invoke.mockResolvedValue({data:{success:true,mode:"preview",
   reflection_rpe_included:false,approval_available:false,proposed:[],
   summary:"Unsupported example"}});
  show();
  fireEvent.click(screen.getByRole("checkbox",{name:/Include my saved effort rating/}));
  fireEvent.click(screen.getByRole("button",{name:"Get coaching suggestions"}));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByText("Unsupported example")).toBeNull();
 });
});
