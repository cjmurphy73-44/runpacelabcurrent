import React from "react";
import { afterEach, describe, it, expect } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import WorkoutReportSummary from "../WorkoutReportSummary";
import PlanVsActualCard from "../PlanVsActualCard";
import CoachInterpretation from "../CoachInterpretation";

// Acceptance pass for the workout report across the sports and evidence states the
// release has to handle: run, ride, swim; linked, unlinked and ambiguous plans;
// missing heart rate and power; structured and older prose coach readings.

afterEach(cleanup);

const show = (node) => render(<MemoryRouter>{node}</MemoryRouter>);

describe("acceptance: sports", () => {
  it("run report shows heart rate and load without a power row", () => {
    show(<WorkoutReportSummary workout={{
      sport: "running", avg_hr: 148, max_hr: 172, session_trimp: 82, load_source: "stream", load_coverage_pct: 96,
    }} />);
    expect(screen.getByText("148 bpm")).toBeTruthy();
    expect(screen.getByText("82 TRIMP")).toBeTruthy();
    expect(screen.getByText("Stream-derived load")).toBeTruthy();
    expect(screen.queryByText("Average power")).toBeNull();
    expect(document.querySelector("details")).toBeNull();
  });

  it("ride report shows device power with its source", () => {
    show(<WorkoutReportSummary workout={{
      sport: "cycling", avg_hr: 141, avg_power: 214, session_trimp: 96, load_source: "stream",
    }} />);
    expect(screen.getByText("Average power")).toBeTruthy();
    expect(screen.getByText("214 W")).toBeTruthy();
    expect(screen.getByText("Device-recorded power for this session.")).toBeTruthy();
  });

  it("swim report never invents a power row", () => {
    show(<WorkoutReportSummary workout={{ sport: "swimming", avg_hr: 138, session_trimp: 44 }} />);
    expect(screen.getByText("138 bpm")).toBeTruthy();
    expect(screen.queryByText("Average power")).toBeNull();
  });
});

describe("acceptance: missing and invalid data", () => {
  it("states that heart rate was not recorded instead of showing a zero", () => {
    show(<WorkoutReportSummary workout={{ sport: "running", session_trimp: 0 }} />);
    expect(screen.getAllByText("Not recorded").length).toBeGreaterThan(0);
    expect(screen.getByText("No usable heart-rate average was saved for this session.")).toBeTruthy();
  });

  it("treats an impossible power value as not recorded", () => {
    show(<WorkoutReportSummary workout={{ sport: "cycling", avg_power: 9999 }} />);
    expect(screen.queryByText(/9999/)).toBeNull();
    expect(screen.getByText("No power sensor data was saved for this session.")).toBeTruthy();
  });
});

describe("acceptance: planned, unlinked and ambiguous", () => {
  it("compares against a linked planned session", () => {
    show(<PlanVsActualCard
      link={{
        state: "linked",
        session: { date: "2026-12-01", sport: "running", prescribed_duration_minutes: 45, prescribed_intensity_zone: "Z2" },
        execution: { plannedMinutes: 45, recordedMinutes: 48, differenceMinutes: 3, sameSport: true, comparisons: [] },
      }}
      workout={{ date: "2026-12-01", sport: "running" }}
    />);
    expect(screen.getByText("Plan vs. actual")).toBeTruthy();
    expect(screen.getByText(/45 min planned/)).toBeTruthy();
    expect(screen.getByText(/3 min longer/)).toBeTruthy();
  });

  it("explains an unlinked session without judging it", () => {
    show(<PlanVsActualCard link={{ state: "no_link", reason: "none_on_date" }} workout={{ date: "2026-12-01" }} />);
    expect(screen.getByText("No linked planned session")).toBeTruthy();
    expect(screen.getByText(/does not mean this workout missed its purpose/)).toBeTruthy();
  });

  it("refuses to pick between two plausible planned sessions", () => {
    show(<PlanVsActualCard link={{ state: "no_link", reason: "ambiguous_multiple" }} workout={{ date: "2026-12-01" }} />);
    expect(screen.getByText(/More than one planned session exists for this date/)).toBeTruthy();
  });

  it("does not compare a planned session from another sport", () => {
    show(<PlanVsActualCard link={{ state: "no_link", reason: "sport_mismatch" }} workout={{ date: "2026-12-01" }} />);
    expect(screen.getByText(/is a different sport/)).toBeTruthy();
  });

  it("stays silent when the caller does not want an unlinked explanation", () => {
    const { container } = render(
      <MemoryRouter>
        <PlanVsActualCard link={{ state: "no_link", reason: "none_on_date" }} allowNoLink={false} />
      </MemoryRouter>,
    );
    expect(container.textContent).toBe("");
  });
});

describe("acceptance: coach readings", () => {
  it("renders a structured reading with evidence and an inference marker", () => {
    show(<CoachInterpretation feedback={{
      status: "complete",
      feedback: "Aerobic session held together.",
      verdict: "Steady aerobic work with a controlled finish.",
      went_well: ["Average HR stayed at 148 bpm across 48 minutes."],
      attention: ["No power data was recorded."],
      next_steps: [{
        action: "Keep the next quality session controlled.",
        basis: "Average HR 148 bpm against a 45 minute prescription",
        kind: "inference",
      }],
    }} />);
    expect(screen.getByText("Steady aerobic work with a controlled finish.")).toBeTruthy();
    expect(screen.getByText("What went well")).toBeTruthy();
    expect(screen.getByText("Deserves attention")).toBeTruthy();
    expect(screen.getByText("Next steps")).toBeTruthy();
    expect(screen.getByText(/Basis: Average HR 148 bpm/)).toBeTruthy();
    expect(screen.getByText("Inference")).toBeTruthy();
    expect(screen.getByText(/not a diagnosis/)).toBeTruthy();
  });

  it("renders an older prose reading without inventing structure", () => {
    show(<CoachInterpretation feedback={{
      status: "complete",
      feedback: "An even aerobic session with no recorded power.",
      highlights: ["Duration matched the prescription."],
    }} />);
    expect(screen.getByText("An even aerobic session with no recorded power.")).toBeTruthy();
    expect(screen.getByText("Duration matched the prescription.")).toBeTruthy();
    expect(screen.queryByText("Next steps")).toBeNull();
    expect(screen.queryByText("What went well")).toBeNull();
  });

  it("offers a retry instead of a claim when the reading failed", () => {
    show(<CoachInterpretation feedback={{ status: "failed", feedback: "The AI coach couldn't analyse this session this time." }} />);
    expect(screen.getByText("Retry needed")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Retry/ })).toBeTruthy();
  });
});