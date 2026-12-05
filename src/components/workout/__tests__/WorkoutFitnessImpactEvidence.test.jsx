import React from "react";
import {describe,it,expect,beforeEach,afterEach,vi} from "vitest";
import {render,screen,cleanup} from "@testing-library/react";
import WorkoutFitnessImpact from "../WorkoutFitnessImpact";
const mocks=vi.hoisted(()=>({filter:vi.fn()}));
vi.mock("@/api/base44Client",()=>({base44:{entities:{DailyMetrics:{filter:mocks.filter}}}}));
afterEach(cleanup);
beforeEach(()=>mocks.filter.mockReset());
const show=()=>render(<WorkoutFitnessImpact athleteId="athlete-one"
 workout={{date:"2026-11-30",id:"workout-one",athlete_id:"athlete-one"}}/>);
describe("modelled training load is not measured fitness or individual session causality",()=>{
 it("labels source-derived daily CTL ATL TSB as modelled training load",async()=>{
   mocks.filter.mockResolvedValue([
      {athlete_id:"athlete-one",date:"2026-11-30",calculated_ctl:42,calculated_atl:50,calculated_tsb:-8},
      {athlete_id:"athlete-one",date:"2026-11-29",calculated_ctl:41,calculated_atl:49,calculated_tsb:-8},
   ]);
   show();
   expect(await screen.findByText("Modelled training load")).toBeTruthy();
   expect(screen.getByText("Chronic load · CTL")).toBeTruthy();
   expect(screen.getByText("Acute load · ATL")).toBeTruthy();
   expect(screen.getByText("Training balance · TSB")).toBeTruthy();
   expect(screen.getByText(/not measured fitness, recovery or the isolated effect/i)).toBeTruthy();
 });
 it("does not mistake an invalid database response for zero modelled load",async()=>{
   mocks.filter.mockResolvedValue({invalid_response:"internal provider message"});
   show();
   expect(await screen.findByText(/could not be verified/)).toBeTruthy();
   expect(screen.queryByText(/internal provider message/)).toBeNull();
 });
 it("distinguishes a genuine but uncalculated day",async()=>{
   mocks.filter.mockResolvedValue([]);
   show();
   expect(await screen.findByText(/has not been calculated for this day/)).toBeTruthy();
 });
});
