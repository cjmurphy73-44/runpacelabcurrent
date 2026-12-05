import React from "react";
import {afterEach,describe,it,expect,vi} from "vitest";
import {cleanup,render,screen,within,fireEvent} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import moment from "moment";
const mocked=vi.hoisted(()=>({data:null,error:false,pending:false,refetch:vi.fn(),download:vi.fn()}));
vi.mock("@tanstack/react-query",()=>({useQuery:()=>({
 data:mocked.data,isError:mocked.error,isPending:mocked.pending,refetch:mocked.refetch,
})}));
vi.mock("@/hooks/useCoachInjurySignal",()=>({useCoachInjurySignal:()=>({level:"none",loading:false})}));
vi.mock("@/hooks/useSubscription",()=>({useSubscription:()=>({plan:"Pro"})}));
vi.mock("@/components/billing/FeatureGate",()=>({default:({children})=><>{children}</>}));
vi.mock("@/components/dashboard/CoachHoldCard",()=>({default:()=>null}));
vi.mock("@/services/workoutExport",()=>({downloadWorkoutFile:(...args)=>mocked.download(...args)}));
import TrainingCalendar from "../TrainingCalendar";
const day=i=>moment().add(i,"days").format("YYYY-MM-DD");
const session=(id,date,sport,status="pending")=>({
 id,date,sport,status,prescribed_duration_minutes:35,training_plan_id:"plan-1",
});
const mount=()=>render(<MemoryRouter><TrainingCalendar athleteId="athlete" startDate={day(0)} onChangeWeek={vi.fn()}/></MemoryRouter>);
afterEach(()=>{cleanup();mocked.data=null;mocked.error=false;mocked.pending=false;mocked.refetch.mockReset();mocked.download.mockReset();});
describe("Calendar accepts the complete seven-day saved plan",()=>{
 it("shows both run and swim on a double-session day instead of dropping the second",()=>{
  mocked.data={plan:{id:"plan-1"},sessions:[
   session("run",day(0),"running"),
   session("swim",day(0),"swimming","completed"),
  ],workoutBySession:{swim:"workout-1"}};
  mount();
  const today=screen.getByRole("region",{name:moment().format("dddd D MMMM")});
  expect(within(today).getByText("Run")).toBeTruthy();
  expect(within(today).getByText("Swim")).toBeTruthy();
  expect(within(today).getByRole("link",{name:"View workout"}).getAttribute("href")).toBe("/workouts/workout-1");
  expect(screen.queryByText(/Target TRIMP/)).toBeNull();
 });
 it("treats no session scheduled as different from explicitly scheduled rest",()=>{
  mocked.data={plan:{id:"plan-1"},sessions:[session("rest",day(1),"rest")],workoutBySession:{}};
  mount();
  expect(screen.getByText("Planned rest")).toBeTruthy();
  expect(screen.getAllByText("No session scheduled").length).toBeGreaterThan(0);
  expect(screen.queryByText("Rest day")).toBeNull();
 });
 it("distinguishes a failed read from no active plan",()=>{
  mocked.error=true;
  mount();
  expect(screen.getByRole("status").textContent).toMatch(/could not be verified/);
  fireEvent.click(screen.getByRole("button",{name:"Retry"}));
  expect(mocked.refetch).toHaveBeenCalledOnce();
 });
});
