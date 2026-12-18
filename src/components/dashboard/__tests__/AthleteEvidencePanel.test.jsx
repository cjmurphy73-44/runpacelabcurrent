import React from "react";
import {MemoryRouter} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AthleteEvidencePanel from "../AthleteEvidencePanel";
import AnalyticsOverview from "@/components/analytics/AnalyticsOverview";
import RecoveryEvidenceCard from "@/components/recovery/RecoveryEvidenceCard";
import { interpretRecoveryEvidence } from "@/lib/athleteEvidenceDisplay";
import { buildCombinedAthleteUnderstanding } from "../../../../base44/shared/athleteUnderstanding";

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
 data_sources:{workouts:"verified_owner_scoped",recovery:"unavailable",coaching:"unavailable"},
 workout_provenance:{state:"source_metadata_audit_only",counts:{
   hr_stream_coverage_reported:4,summary_estimated:3,
 }},
});
function withMultisport() {
 const payload=sample();
 payload.multisport_training_timeline={
   state:"observational_only",schema_version:1,completeness:"saved_workouts_only",
   groups:["all","running","cycling","swimming","other"],
   weeks:Array.from({length:8},(_,weeks_ago)=>({
     weeks_ago,
     all:{sessions:3,recorded_minutes:180,observed_days:2},
     running:{sessions:1,recorded_minutes:45,observed_days:1},
     cycling:{sessions:1,recorded_minutes:90,observed_days:1},
     swimming:{sessions:1,recorded_minutes:45,observed_days:1},
     other:{sessions:0,recorded_minutes:0,observed_days:0},
   })),
   exclusions:{invalid_sessions:0,colliding_recordings:2,duplicate_row_ids:0,
     sessions_missing_source_identity:1},
 };
 return payload;
}
function mount(client=new QueryClient({defaultOptions:{queries:{retry:false}}}),athlete={id:"profile-one"}){
 return render(<QueryClientProvider client={client}><MemoryRouter><AthleteEvidencePanel athlete={athlete}/></MemoryRouter></QueryClientProvider>);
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
   expect(screen.getByText(/Recovery observations could not be verified/)).toBeTruthy();
   expect(screen.getByText(/Coaching restrictions could not be checked/)).toBeTruthy();
   expect(mocks.invoke).toHaveBeenCalledWith("athleteUnderstanding",{athlete_id:"profile-one"});
   expect(mocks.invoke).toHaveBeenCalledTimes(1);
   fireEvent.click(screen.getByRole("button",{name:/show source and uncertainty details/i}));
   expect(screen.getByText(/metadata reports, not independently verified durable files/i)).toBeTruthy();
 });
 it("filters the verified eight-week chart by sport and exposes keyboard-readable weekly data",async()=>{
   mocks.invoke.mockResolvedValue({data:withMultisport()});
   mount();
   expect(await screen.findByRole("group",{name:/filter training history by sport/i})).toBeTruthy();
   const summary=screen.getByLabelText("Observed training over the last 28 days");
   expect(summary.textContent).toContain("720 min");
   expect(summary.textContent).toContain("12");
   const all=screen.getByRole("button",{name:"All sports"});
   const cycling=screen.getByRole("button",{name:"Cycling"});
   expect(all.getAttribute("aria-pressed")).toBe("true");
   fireEvent.click(cycling);
   expect(cycling.getAttribute("aria-pressed")).toBe("true");
   expect(screen.getByRole("img",{name:/recorded cycling training minutes by week/i})).toBeTruthy();
   fireEvent.click(screen.getByText("Accessible weekly training data"));
   expect(screen.getByRole("table")).toBeTruthy();
   expect(screen.getAllByText("90").length).toBeGreaterThan(0);
   expect(screen.getByText(/2 sessions with conflicting recording identities/)).toBeTruthy();
   expect(screen.queryByText(/fitness improved/i)).toBeNull();
 });
 it("the last 28 days always uses week ages 0–3, not the oldest four buckets",async()=>{
   const payload=withMultisport();
   payload.multisport_training_timeline.weeks=payload.multisport_training_timeline.weeks.map(w=>{
     const recent=w.weeks_ago<4;
     const minutes=recent?100:500;
     return {...w,all:{...w.all,recorded_minutes:minutes,sessions:recent?2:4},
       running:{...w.running,recorded_minutes:recent?25:125,sessions:recent?1:2},
       cycling:{...w.cycling,recorded_minutes:recent?75:375,sessions:recent?1:2},
       swimming:{...w.swimming,recorded_minutes:0,sessions:0,observed_days:0},
       other:{...w.other,recorded_minutes:0,sessions:0},
     };
   });
   mocks.invoke.mockResolvedValue({data:payload});
   mount();
   const snapshot=await screen.findByLabelText("Observed training over the last 28 days");
   expect(snapshot.textContent).toContain("400 min");
   expect(snapshot.textContent).toContain("8");
   expect(snapshot.textContent).not.toContain("2,000 min");
 });
 it("shows sport-specific observations, never claims fitness or prescription",async()=>{
   const payload=withMultisport();
   payload.matched_efforts={
     swimming:{state:"descriptive_only",sport:"swimming",metric:"recorded_seconds_per_100m",
       quality:"recorded_session_summaries_only",
       older:{median_seconds_per_100m:120,distinct_days:4},
       recent:{median_seconds_per_100m:110,distinct_days:4},
       recorded_pace_change_percent:-8.33},
   };
   mocks.invoke.mockResolvedValue({data:payload});
   mount();
   expect(await screen.findByRole("heading",{name:"Your last four weeks"})).toBeTruthy();
   expect(screen.getByText(/120.0 → 110.0 sec\/100 m/)).toBeTruthy();
   expect(screen.getByText(/Recorded swim pace; lower means faster/)).toBeTruthy();
 });
 it("displays TRIMP and TSS independently, without summing or implying fitness",async()=>{
   const payload=withMultisport();
   payload.history={state:"available",recorded_sports:{running:{sessions:1,minutes:40}},
     load_by_unit:{
       trimp:{total:95,sessions:2,stream:1,estimated:1,unspecified:0},
       tss:{total:185,sessions:3,stream:2,estimated:1,unspecified:0},
       unknown:1,
     }};
   mocks.invoke.mockResolvedValue({data:payload});
   mount();
   fireEvent.click(await screen.findByText("Sport breakdown and load sources"));
   expect(await screen.findByRole("region",{name:/recorded training-load provenance/i})).toBeTruthy();
   expect(screen.getByText("95.0")).toBeTruthy();
   expect(screen.getByText("185.0")).toBeTruthy();
   expect(screen.getByText(/TRIMP and TSS have different units/)).toBeTruthy();
   expect(screen.queryByText("280.0")).toBeNull();
 });
 it("shows a restricted saved-workout fallback if science service is down, without inventing readiness",async()=>{
   mocks.invoke.mockRejectedValue(new Error("offline"));
   const savedWorkouts=[{id:"saved-1",athlete_id:"profile-one",
      date:new Date().toISOString().slice(0,10),sport:"running",duration_minutes:42},
     {id:"saved-2",athlete_id:"profile-one",
      date:new Date().toISOString().slice(0,10),sport:"cycling",duration_minutes:55}];
   const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
   render(<QueryClientProvider client={client}><MemoryRouter><AthleteEvidencePanel athlete={{id:"profile-one"}} savedWorkouts={savedWorkouts}/></MemoryRouter></QueryClientProvider>);
   expect(await screen.findByText(/Deeper insights couldn’t load/)).toBeTruthy();
   expect(screen.getByText("Saved sessions")).toBeTruthy();
   expect(screen.getAllByText("2").length).toBeGreaterThan(0);
   expect(screen.getByText(/Based on workouts loaded on this page/)).toBeTruthy();
   expect(screen.getByRole("link",{name:"View workouts"}).getAttribute("href")).toBe("/workouts");
   expect(screen.queryByText(/Recorded running volume:/)).toBeNull();
 });
 it("fails closed without inventing evidence on errors",async()=>{
   mocks.invoke.mockRejectedValue(new Error("network failed"));
   mount();
   expect(await screen.findByText(/Deeper insights couldn’t load/)).toBeTruthy();
   fireEvent.click(screen.getByText(/Why aren’t my insights showing/));
   expect(screen.getByText(/Verified training history is unavailable/)).toBeTruthy();
   expect(screen.queryByText(/Recorded running volume:/)).toBeNull();
 });
 it("distinguishes a missing owner profile without showing raw backend details",async()=>{
   mocks.invoke.mockRejectedValue({response:{status:404,data:{error:"private user id: 123"}}});
   mount();
   expect(await screen.findByText(/Deeper insights couldn’t load/)).toBeTruthy();
   fireEvent.click(screen.getByText(/Why aren’t my insights showing/));
   expect(screen.getByText(/Profile verification failed.*Reference: PROFILE/i)).toBeTruthy();
   expect(screen.queryByText(/private user id: 123/)).toBeNull();
 });
 it("explains unavailable workout storage without inventing training trends",async()=>{
   mocks.invoke.mockRejectedValue({response:{status:503,data:{reason:"workout_history_unavailable"}}});
   mount();
   expect(await screen.findByText(/Deeper insights couldn’t load/)).toBeTruthy();
   fireEvent.click(screen.getByText(/Why aren’t my insights showing/));
   expect(screen.getByText(/Saved workout history could not be read.*HISTORY_READ/)).toBeTruthy();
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


describe("Shared athlete evidence across Home, Analytics and Recovery", () => {
 const athlete = { id: "profile-one" };
 const report = () => ({
   ...buildCombinedAthleteUnderstanding([], [
     { date: "2026-12-04", hrv: 99, resting_hr: 52 },
     { date: "2026-12-04", hrv: 89 },
     { date: "2026-12-03", sleep_duration_hours: 7.5 },
     ...Array.from({length: 7}, (_, index) => ({
       date: "2026-11-" + String(30 - index), resting_hr: 60,
     })),
   ], "2026-12-04"),
   data_sources: { workouts: "verified_owner_scoped", recovery: "owner_scoped" },
 });
 const provider = (client, element) =>
   <QueryClientProvider client={client}><MemoryRouter>{element}</MemoryRouter></QueryClientProvider>;

 beforeEach(() => {mocks.user = { id: "owner" }; mocks.invoke.mockReset();});
 afterEach(cleanup);

 it("reuses one report across routes, then refreshes after invalidation", async () => {
   mocks.invoke.mockResolvedValue({ data: report() });
   const client = new QueryClient();
   const home = mount(client, athlete);
   await screen.findByText("See your sessions and training patterns.");
   home.unmount();
   const analytics = render(provider(client, <AnalyticsOverview athlete={athlete} />));
   await screen.findByText("Your last four weeks");
   analytics.unmount();
   render(provider(client, <RecoveryEvidenceCard athleteId={athlete.id} />));
   expect(await screen.findByText("52 bpm")).toBeTruthy();
   expect(screen.getByText("Median 60 bpm across 7 earlier days")).toBeTruthy();
   expect(screen.getByText("Below your recent median")).toBeTruthy();
   expect(screen.getByText("Saved readings disagree for this day.")).toBeTruthy();
   expect(screen.getByText("7.5 h")).toBeTruthy();
   expect(screen.getByText("Building your baseline · 0 of 7 earlier days")).toBeTruthy();
   expect(screen.queryByText(/99 ms|89 ms/)).toBeNull();
   expect(mocks.invoke).toHaveBeenCalledTimes(1);
   const changed = report();
   changed.history.recovery.resting_hr.value = 53;
   mocks.invoke.mockResolvedValue({ data: changed });
   await client.invalidateQueries({ queryKey: ["athlete-understanding-readonly-v5"] });
   expect(await screen.findByText("53 bpm")).toBeTruthy();
   expect(mocks.invoke).toHaveBeenCalledTimes(2);
 });

 it("withholds previous readings immediately when the authenticated account changes", async () => {
   const client = new QueryClient();
   mocks.invoke.mockResolvedValueOnce(report()).mockRejectedValueOnce({
     response: { status: 404, data: { error: "private account details" } },
   });
   const view = () => provider(client, <RecoveryEvidenceCard athleteId={athlete.id} />);
   const ui = render(view());
   expect(await screen.findByText("52 bpm")).toBeTruthy();
   mocks.user = { id: "unrelated-owner" };
   ui.rerender(view());
   expect(screen.queryByText("52 bpm")).toBeNull();
   expect(await screen.findByText(/Recovery observations couldn’t be verified/)).toBeTruthy();
   expect(screen.queryByText("private account details")).toBeNull();
   expect(mocks.invoke).toHaveBeenCalledTimes(2);
 });

 it("independently withholds out-of-date, unverified and privacy-unsafe readings", () => {
   const payload = report();
   payload.longitudinal_running = null;
   payload.history.recovery.resting_hr.observed_on = "2026-12-02";
   payload.history.recovery.hrv.observed_on = "2026-11-31";
   expect(interpretRecoveryEvidence(payload).metrics.map(metric => metric.state))
     .toEqual(["unavailable", "unavailable", "building"]);
   expect(interpretRecoveryEvidence({ ...payload, data_sources: { recovery: "unavailable" } }).metrics)
     .toEqual([]);
   expect(interpretRecoveryEvidence({ ...payload, privacy: { journal_included: true } }).metrics)
     .toEqual([]);
 });
});

describe("Recovery pattern presentation",()=>{
 const day="2026-12-05";
 const payload=()=>({...buildCombinedAthleteUnderstanding([],Array.from({length:35},(_,i)=>({
   date:new Date(Date.parse(day)-i*86400000).toISOString().slice(0,10),
   hrv:i<7?40:50,resting_hr:52,
 })),day),data_sources:{workouts:"verified_owner_scoped",recovery:"owner_scoped"}});
 beforeEach(()=>{mocks.user={id:"owner"};mocks.invoke.mockReset();});
 afterEach(cleanup);
 it("shows server-computed medians and coverage on Recovery",async()=>{
  mocks.invoke.mockResolvedValue({data:payload()});
  render(<QueryClientProvider client={new QueryClient()}><RecoveryEvidenceCard athleteId="profile-one"/></QueryClientProvider>);
  expect(await screen.findByText("Recent recovery patterns")).toBeTruthy();
  expect(screen.getByText("Recent median vs 50 ms earlier")).toBeTruthy();
  expect(screen.getByText("Below your earlier median")).toBeTruthy();
  expect(screen.getAllByText("7/7 recent days · 28/28 earlier days").length).toBe(2);
  expect(screen.getByText("Building your recovery history")).toBeTruthy();
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
 });
 it("rejects malformed channels independently and keeps older reports usable",()=>{
  const p=payload();p.recovery_patterns.channels.hrv.difference=500;
  const result=interpretRecoveryEvidence(p);
  expect(result.patterns.map(x=>x.state)).toEqual(["unavailable","compared","building"]);
  expect(interpretRecoveryEvidence({...p,recovery_patterns:null}).patterns).toBeNull();
  expect(interpretRecoveryEvidence({...p,data_sources:{recovery:"unavailable"}}).patterns).toBeUndefined();
 });
});