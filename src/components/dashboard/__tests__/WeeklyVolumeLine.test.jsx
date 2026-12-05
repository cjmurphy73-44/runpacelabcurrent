import React from "react";
import {beforeEach,describe,it,expect,vi} from "vitest";
import {render,screen,cleanup,waitFor,fireEvent} from "@testing-library/react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {afterEach} from "vitest";
import WeeklyVolumeLine from "../WeeklyVolumeLine";
const mocks=vi.hoisted(()=>({load:vi.fn()}));
vi.mock("@/services/weeklyVolumeSnapshot",()=>({
 loadWeeklyVolumeSnapshot:mocks.load,
}));
vi.mock("@/api/base44Client",()=>({base44:{entities:{}}}));
const mount=()=>{
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 return render(<QueryClientProvider client={client}><WeeklyVolumeLine athleteId="athlete-own"/></QueryClientProvider>);
};
beforeEach(()=>mocks.load.mockReset());
afterEach(cleanup);
describe("weekly volume honest athlete UI",()=>{
 it("shows observed minutes from one active plan without conflating them with completed sessions",async()=>{
  mocks.load.mockResolvedValue({
    state:"available",active_plan_id:"plan-own",planned_minutes:300,recorded_minutes:150,
    observed_workouts:3,completeness:"verified_saved_workouts_only",
    caveat:"Missing workouts are unobserved.",
  });
  mount();
  expect(await screen.findByText(/recorded minutes/i)).toBeTruthy();
  expect(screen.getByText(/50% of active-plan minutes/)).toBeTruthy();
  expect(mocks.load).toHaveBeenCalledOnce();
  expect(mocks.load.mock.calls[0][1]).toBe("athlete-own");
 });
 it("does not show a fabricated zero or rest after a failed read and can retry",async()=>{
  mocks.load.mockRejectedValueOnce(new Error("private backend error"))
    .mockResolvedValueOnce({state:"available",active_plan_id:null,
      planned_minutes:0,recorded_minutes:47,observed_workouts:2,
      caveat:"Incomplete providers."});
  mount();
  expect(await screen.findByText(/Weekly training totals could not be verified/)).toBeTruthy();
  expect(screen.queryByText(/Rest Day/)).toBeNull();
  expect(screen.queryByText(/private backend error/)).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:/retry weekly totals/i}));
  expect(await screen.findByText(/47/)).toBeTruthy();
  await waitFor(()=>expect(mocks.load).toHaveBeenCalledTimes(2));
 });
 it("treats an empty verified week as unobserved, not definite rest",async()=>{
  mocks.load.mockResolvedValue({state:"available",active_plan_id:null,
    planned_minutes:0,recorded_minutes:0,observed_workouts:0,
    caveat:"Missing provider recordings do not prove rest."});
  mount();
  expect(await screen.findByText(/Missing imports may not reflect actual rest/)).toBeTruthy();
 });
});
