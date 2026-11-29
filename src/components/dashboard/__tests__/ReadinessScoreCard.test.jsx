import React from "react";
import { cleanup,render,screen } from "@testing-library/react";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import ReadinessScoreCard from "../ReadinessScoreCard";
const mocks=vi.hoisted(()=>({invoke:vi.fn(),metrics:[]}));
vi.mock("@/api/base44Client",()=>({base44:{functions:{invoke:mocks.invoke}}}));
vi.mock("@/context/FitnessContext",()=>({useFitness:()=>({dailyMetrics:mocks.metrics})}));
vi.mock("@/components/dashboard/RecoverySourceBadge",()=>({
 default:({source})=><span>{source}</span>,
}));
describe("Readiness Card source integrity",()=>{
 beforeEach(()=>{mocks.invoke.mockReset();mocks.metrics=[];});
 afterEach(cleanup);
 it("shows only a dated modelled estimate with no fatigue diagnosis",async()=>{
   mocks.invoke.mockResolvedValue({data:{readiness:{
     score:44,freshness:"recent",observed_on:"2026-11-29",data_age_days:0,
     has_baseline:true,signal_count:3,
   }}});
   render(<ReadinessScoreCard/>);
   expect(await screen.findByText("Lower modelled readiness")).toBeTruthy();
   expect(screen.getByText(/not a diagnosis of fatigue/i)).toBeTruthy();
   expect(screen.getByText(/Observed 2026-11-29/)).toBeTruthy();
   expect(screen.queryByText("High fatigue")).toBeNull();
 });
 it("does not display stale backend scores",async()=>{
   mocks.invoke.mockResolvedValue({data:{readiness:{
     score:92,freshness:"stale",observed_on:"2026-11-20",data_age_days:9,
   }}});
   render(<ReadinessScoreCard/>);
   expect(await screen.findByText("Recovery readings outdated")).toBeTruthy();
   expect(screen.queryByText("92")).toBeNull();
 });
 it("refuses an older score response lacking freshness evidence",async()=>{
   mocks.invoke.mockResolvedValue({data:{readiness:{score:78,signal_count:2}}});
   render(<ReadinessScoreCard/>);
   expect(await screen.findByText("Recovery data needed")).toBeTruthy();
   expect(screen.queryByText("78")).toBeNull();
 });
 it("keeps device scores separate from model scores",async()=>{
   mocks.metrics=[{id:"d",date:"2026-11-29",provider_readiness_score:70,
     provider_readiness_source:"garmin"}];
   mocks.invoke.mockResolvedValue({data:{readiness:{
     score:65,freshness:"recent",observed_on:"2026-11-29",data_age_days:0,
     has_baseline:true,signal_count:2,
   }}});
   render(<ReadinessScoreCard/>);
   expect(await screen.findByText(/Device-reported readiness: 70/)).toBeTruthy();
   expect(screen.getByText(/Different models are not directly comparable/)).toBeTruthy();
   expect(screen.queryByText(/vs. holistic/)).toBeNull();
 });
});
