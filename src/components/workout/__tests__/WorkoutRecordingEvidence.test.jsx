import React from "react";
import {describe,it,expect} from "vitest";
import {fireEvent,render,screen,cleanup} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {afterEach} from "vitest";
import WorkoutRecordingEvidence from "../WorkoutRecordingEvidence";
afterEach(cleanup);
const samples=(fn,n=121)=>Array.from({length:n},(_,time)=>({time,...fn(time)}));
const show=(workout,verifiedOriginal=false)=>render(
 <MemoryRouter><WorkoutRecordingEvidence workout={workout} verifiedOriginal={verifiedOriginal}/></MemoryRouter>);
describe("recording readback transparency on workout detail",()=>{
 it("keeps full power-only cycling separate from verified HR zones",()=>{
   show({duration_seconds:120,streams:samples(()=>({power:180}))});
   expect(screen.getByText("Dense inline recording available")).toBeTruthy();
   fireEvent.click(screen.getByText("Coverage and source details"));
   expect(screen.getByText(/Recorded power coverage: 100%/)).toBeTruthy();
   expect(screen.getByText(/HR zones need verified, sufficiently complete/)).toBeTruthy();
 });
 it("does not call an original file verified just because a SHA exists",()=>{
   show({duration_seconds:120,original_recording_sha256:"f".repeat(64)});
   expect(screen.getByText("Original recording saved; readback not yet checked")).toBeTruthy();
   expect(screen.getByText(/HR zones need verified/)).toBeTruthy();
   expect(screen.queryByRole("link", { name: /Import an original/i })).toBeNull();
   expect(screen.queryByText("Original recording verified for this session")).toBeNull();
 });
 it("keeps a summary workout useful and points to the exact-workout recovery controls", () => {
   render(<WorkoutRecordingEvidence workout={{ duration_seconds: 120 }} recoveryAvailable />);
   expect(screen.getByText(/Saved workout totals are available/)).toBeTruthy();
   expect(screen.getByText(/Recover or attach the original below/)).toBeTruthy();
   expect(screen.queryByRole("link")).toBeNull();
 });
 it("only presents verified original after an explicit positive readback",()=>{
   show({duration_seconds:120,streams:samples(()=>({heart_rate:135})),
     original_recording_sha256:"a".repeat(64)},true);
   expect(screen.getByText("Original recording verified for this session")).toBeTruthy();
   expect(screen.queryByRole("link",{name:/Import an original FIT or TCX file/i})).toBeNull();
 });
});
