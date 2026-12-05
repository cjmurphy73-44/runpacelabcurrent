import React from "react";
import {afterEach,describe,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
const fixtures=vi.hoisted(()=>({history:{rowsChecked:0,summaryComplete:true,bySport:{}},status:"ready",athlete:true}));
vi.mock("@tanstack/react-query",()=>({useQuery:()=>({
 data:fixtures.status==="ready"?fixtures.history:undefined,
 isPending:fixtures.status==="pending",isError:fixtures.status==="error",
 isFetching:false,refetch:vi.fn(),
})}));
vi.mock("@/hooks/useAthlete",()=>({useAthlete:()=>({
 athlete:fixtures.athlete?{id:"athlete-one"}:null,accountId:"owner-one",
 loading:false,error:null,refetch:vi.fn(),
})}));
vi.mock("@/api/base44Client",()=>({base44:{entities:{WorkoutSession:{filter:vi.fn()}}}}));
vi.mock("@/context/UIPreferencesContext",()=>({useUIPreferences:()=>({lens:"simplified"})}));
import Pbs from "../../pages/Pbs";
const record = { timeMinutes: 25, fromSplit: false, session: { id: "source-one", date: "2026-11-29" } };
const runningHistory = { rowsChecked: 501, summaryComplete: true, bySport: {
  running: { best: { "5k": record }, seasonal: {} },
} };
const show=()=>render(<MemoryRouter><Pbs/></MemoryRouter>);
afterEach(()=>{cleanup();fixtures.history={rowsChecked:0,summaryComplete:true,bySport:{}};fixtures.status="ready";fixtures.athlete=true;});
describe("personal records overview and minor usability states",()=>{
 it("labels a whole-session candidate as bounded, with an exact source link",()=>{
  fixtures.history=runningHistory;
  show();
  expect(screen.getAllByText("25:00").length).toBeGreaterThan(0);
  expect(screen.getByText(/Best in loaded history/)).toBeTruthy();
  expect(screen.getByText("Whole-session distance and duration")).toBeTruthy();
  expect(screen.getByRole("link",{name:"Review source workout"}).getAttribute("href"))
   .toBe("/workouts/source-one");
  expect(screen.queryByText(/all.time best/i)).toBeNull();
 });
 it("discloses bounded history instead of silently claiming lifetime records",()=>{
  fixtures.history={...runningHistory,summaryComplete:false};
  show();
  expect(screen.getByRole("status").textContent).toMatch(/History exceeds the scan limit/);
  expect(screen.getByText(/Some saved workouts may be missing/)).toBeTruthy();
 });
 it("keeps incomplete reads distinct from an empty workout history",()=>{
  fixtures.status="error";
  show();
  expect(screen.getByText(/record history could not be verified/)).toBeTruthy();
  expect(screen.queryByText("No saved workouts yet.")).toBeNull();
 });
 it("presents an actionable empty state",()=>{
  show();
  expect(screen.getByText(/No saved workouts yet/)).toBeTruthy();
  expect(screen.getByRole("link",{name:/Import workout/}).getAttribute("href")).toBe("/import");
 });
 it("allows cycling selections without displaying running distance records",()=>{
  fixtures.history=runningHistory;
  show();
  fireEvent.click(screen.getByRole("button",{name:"Cycling"}));
  expect(screen.getByText(/No qualifying distance bests/)).toBeTruthy();
 });
});
