import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AthleteEvidencePanel from "../AthleteEvidencePanel";

const mocks=vi.hoisted(()=>({invoke:vi.fn(),user:{id:"owner"}}));
vi.mock("@/services/providers/ServiceContext",()=>({
 useServices:()=>({functionGateway:{invoke:mocks.invoke}}),
}));
vi.mock("@/lib/AuthContext",()=>({useAuth:()=>({user:mocks.user})}));
const sample=()=>({
 state:"observational_only",schema_version:5,
 privacy:{journal_included:false,coach_access_to_journal:false},
 longitudinal_running:{
   state:"observational_only",recorded_volume_change_percent:null,
   interruption_context:"possible_interruption_context",
   continuity:{history_complete:false},
   weeks:Array.from({length:8},(_,weeks_ago)=>({
      weeks_ago,recorded_minutes:weeks_ago*20,
      distinct_running_days:weeks_ago%3,recorded_distance_km:weeks_ago*2,
   })),
 },
 science_evidence_gate:{state:"evidence_bound",running_volume:"withheld",
   warning_codes:["incomplete_recording_identity","partial_recording_history"]},
 workout_provenance:{state:"source_metadata_audit_only",counts:{
   hr_stream_coverage_reported:4,summary_estimated:3,
 }},
});
function mount(client=new QueryClient({defaultOptions:{queries:{retry:false}}}),athlete={id:"profile-one"}){
 return render(<QueryClientProvider client={client}><AthleteEvidencePanel athlete={athlete}/></QueryClientProvider>);
}
describe("Athlete Home training evidence",()=>{
 beforeEach(()=>{mocks.invoke.mockReset();mocks.user={id:"owner"};});
 afterEach(cleanup);
 it("requests only server-owned aggregate evidence and displays caveats",async()=>{
   mocks.invoke.mockResolvedValue({data:sample()});
   mount();
   expect(await screen.findByText(/Not enough trustworthy history/)).toBeTruthy();
   expect(screen.getByText(/possible training restriction was mentioned/i)).toBeTruthy();
   expect(screen.getByText(/A zero does not prove rest/)).toBeTruthy();
   expect(mocks.invoke).toHaveBeenCalledWith("athleteUnderstanding",{});
   expect(mocks.invoke).toHaveBeenCalledTimes(1);
   fireEvent.click(screen.getByRole("button",{name:/show source and uncertainty details/i}));
   expect(screen.getByText(/metadata reports, not independently verified durable files/i)).toBeTruthy();
 });
 it("fails closed without inventing evidence on errors",async()=>{
   mocks.invoke.mockRejectedValue(new Error("network failed"));
   mount();
   expect(await screen.findByText(/Verified training history is unavailable/)).toBeTruthy();
   expect(screen.queryByText(/Recorded running volume:/)).toBeNull();
 });
 it("never sends a request without an authenticated athlete",()=>{
   mocks.user=null;
   mount();
   expect(mocks.invoke).not.toHaveBeenCalled();
 });
 it("shows a descriptive change only when server evidence permits it",async()=>{
   const payload=sample();payload.longitudinal_running.recorded_volume_change_percent=12;
   payload.science_evidence_gate.running_volume="descriptive_recorded_minutes";
   mocks.invoke.mockResolvedValue({data:payload});
   mount();
   expect(await screen.findByText(/\+12.0%/)).toBeTruthy();
   expect(screen.getByText(/This does not establish fitness change/)).toBeTruthy();
 });
});
