import React from "react";
import {afterEach,describe,it,expect,vi} from "vitest";
import {cleanup,render,screen,fireEvent} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
const state=vi.hoisted(()=>({athlete:true,error:false,loading:false}));
vi.mock("@/hooks/useAthlete",()=>({useAthlete:()=>({
 athlete:state.athlete?{id:"owner",max_heart_rate:180}:null,
 loading:state.loading,error:state.error?new Error("provider confidential error"):null,
 refetch:vi.fn(),
})}));
vi.mock("@/components/analytics/AnalyticsOverview",()=>({default:()=>(
 <section aria-label="Verified training overview">Verified recorded progression</section>
)}));
vi.mock("@/components/analytics/AnomalyAlertBanner",()=>({default:()=>null}));
vi.mock("@/components/analytics/FitnessTrendCharts",()=>({default:()=>(
 <section aria-label="Training-load models preview">Modelled load chart</section>
)}));
vi.mock("@/components/analytics/PowerPaceHistograms",()=>({default:()=>(
 <section aria-label="Recorded power and pace">Sport-specific histograms</section>
)}));
vi.mock("@/components/analytics/RaceTaperCalculator",()=>({default:()=>(
 <section aria-label="Optional taper">Taper simulation</section>
)}));
vi.mock("@/context/UIPreferencesContext",()=>({useUIPreferences:()=>({lens:"simplified"})}));
import AdvancedAnalytics from "../../pages/AdvancedAnalytics";
const show=()=>render(<MemoryRouter><AdvancedAnalytics/></MemoryRouter>);
afterEach(()=>{cleanup();state.athlete=true;state.error=false;state.loading=false;});
describe("Advanced Analytics athlete-first hierarchy",()=>{
 it("leads with recorded progression and record/history navigation rather than mixed-unit charts",()=>{
  show();
  expect(screen.getByRole("heading",{name:"Training Analytics"})).toBeTruthy();
  expect(screen.getByRole("region",{name:"Verified training overview"})).toBeTruthy();
  expect(screen.getByRole("link",{name:/Personal Records/}).getAttribute("href")).toBe("/pbs");
  expect(screen.getByRole("link",{name:/Workout History/}).getAttribute("href")).toBe("/workouts");
  expect(screen.queryByRole("heading",{name:"Compliance Matrix"})).toBeNull();
  expect(screen.queryByRole("heading",{name:"Performance Trend Matrix"})).toBeNull();
  expect(screen.queryByText("Modelled load chart")).toBeNull();
 });
 it("opens modelled analysis explicitly and keeps optional planning separate",()=>{
  show();
  fireEvent.click(screen.getByRole("button",{name:/Training-load models/}));
  expect(screen.getByText("Modelled load chart")).toBeTruthy();
  expect(screen.queryByText("Taper simulation")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:/Race taper planning/}));
  expect(screen.getByText("Taper simulation")).toBeTruthy();
  expect(screen.getByText(/TRIMP is not interchangeable with TSS/)).toBeTruthy();
 });
 it("fails visibly on a profile read error without revealing backend exceptions",()=>{
  state.error=true;show();
  expect(screen.getByText("Couldn't reach your profile")).toBeTruthy();
  expect(screen.queryByText(/provider confidential error/)).toBeNull();
 });
 it("sends new athletes to onboarding rather than fabricating an analytics baseline",()=>{
  state.athlete=false;show();
  expect(screen.getByRole("link",{name:"Go to Dashboard"}).getAttribute("href")).toBe("/app");
  expect(screen.queryByText("Verified recorded progression")).toBeNull();
 });
});
