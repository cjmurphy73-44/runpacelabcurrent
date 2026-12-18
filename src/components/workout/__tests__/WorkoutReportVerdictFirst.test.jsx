import React from "react";
import { afterEach, describe, it, expect } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import WorkoutReportSummary from "../WorkoutReportSummary";
import PlanVsActualCard from "../PlanVsActualCard";
import CoachInterpretation from "../CoachInterpretation";

afterEach(cleanup);

const show = (node) => render(<MemoryRouter>{node}</MemoryRouter>);

describe("verdict-first workout report", () => {
  it("shows primary measurements without any interaction", () => {
    show(<WorkoutReportSummary workout={{
      sport: "running", avg_hr: 144, max_hr: 171, session_trimp: 80, load_source: "summary",
    }} />);
    expect(screen.getByRole("heading", { name: "Session measurements" })).toBeTruthy();
    expect(screen.getByText("Average HR")).toBeTruthy();
    expect(screen.getByText("144 bpm")).toBeTruthy();
    expect(screen.getByText("Max HR")).toBeTruthy();
    expect(screen.getByText("80 TRIMP")).toBeTruthy();
    expect(screen.getByText("Estimated from summary")).toBeTruthy();
    expect(document.querySelector("details")).toBeNull();
  });

  it("does not show a power row for a sport without power data", () => {
    show(<WorkoutReportSummary workout={{ sport: "running", avg_hr: 144 }} />);
    expect(screen.queryByText("Average power")).toBeNull();
  });

  it("states plainly when no planned session is linked", () => {
    show(<PlanVsActualCard link={{ state: "no_link", reason: "none_on_date" }} workout={{ date: "2026-12-01" }} />);
    expect(screen.getByText("No linked planned session")).toBeTruthy();
    expect(screen.getByText(/does not mean this workout missed its purpose/)).toBeTruthy();
  });

  it("shows a same-date planned session as context without judging a match", () => {
    show(<PlanVsActualCard
      link={{
        state: "unlinked_candidate", reason: "unique_date_sport",
        session: {
          id: "c1", athlete_id: "a1", sport: "running", date: "2026-12-01",
          prescribed_duration_minutes: 40, prescribed_intensity_zone: "Z2 endurance",
          target_hr_low: 140, target_hr_high: 155,
        },
      }}
      workout={{ date: "2026-12-01" }} />);
    expect(screen.getByText(/not linked to this workout/)).toBeTruthy();
    expect(screen.getByText(/Target HR 140–155 bpm/)).toBeTruthy();
    expect(screen.getByText(/No match or mismatch is judged/)).toBeTruthy();
  });

  it("puts the planned target beside the actual execution when linked", () => {
    show(<PlanVsActualCard
      link={{
        state: "linked",
        session: { id: "s1", athlete_id: "a1", sport: "running", date: "2026-12-01", prescribed_intensity_zone: "Z2 endurance" },
        execution: {
          plannedMinutes: 40, recordedMinutes: 42, differenceMinutes: 2, sameSport: true,
          comparisons: [{ label: "Heart rate", target: "140–155 bpm", recorded: "146 bpm average" }],
        },
      }}
      workout={{ date: "2026-12-01" }} />);
    expect(screen.getByText(/40 min planned/)).toBeTruthy();
    expect(screen.getByText(/146 bpm average/)).toBeTruthy();
    expect(screen.getByText(/do not show which intervals met their targets/)).toBeTruthy();
  });

  it("renders a structured coach reading with its evidence and inference label", () => {
    show(<CoachInterpretation feedback={{
      status: "complete",
      verdict: "A steady aerobic run at an even effort.",
      went_well: ["Average HR held at 142 bpm."],
      attention: ["No cadence data was recorded."],
      next_steps: [{
        action: "Repeat a similar easy run this week.",
        basis: "Average HR 142 bpm over 40 min",
        kind: "inference",
      }],
    }} />);
    expect(screen.getByText("A steady aerobic run at an even effort.")).toBeTruthy();
    expect(screen.getByText("What went well")).toBeTruthy();
    expect(screen.getByText("Deserves attention")).toBeTruthy();
    expect(screen.getByText(/Basis: Average HR 142 bpm over 40 min/)).toBeTruthy();
    expect(screen.getByText("Inference")).toBeTruthy();
    expect(screen.getByText(/not a diagnosis/)).toBeTruthy();
  });

  it("keeps older prose insights readable", () => {
    show(<CoachInterpretation feedback={{
      status: "complete", feedback: "Previously saved coaching prose.", highlights: ["Kept the effort even"],
    }} />);
    expect(screen.getByText("Previously saved coaching prose.")).toBeTruthy();
    expect(screen.getByText("Kept the effort even")).toBeTruthy();
  });
});