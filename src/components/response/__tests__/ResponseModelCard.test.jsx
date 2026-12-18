import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import ResponseModelCard from "../ResponseModelCard";
import PlanSimulationCard from "../PlanSimulationCard";

const calibrated = {
  sport: "running",
  label: "Running",
  unit: "m/s per bpm",
  status: "authoritative",
  statusLabel: "Calibrated",
  confidence: "high",
  sessions: 46,
  streamSharePct: 78,
  spanDays: 150,
  ctlRange: 28,
  fatigueTerm: true,
  r2: 0.62,
  residualSd: 0.014,
  slopePctPer10: 3.8,
  slopeInterval: [2.1, 5.5],
  fatiguePctPer10: 1.4,
  fatigueInterval: [-0.6, 3.4],
  validation: {
    improvementPct: 24.1,
    baseline: "time_trend",
    baselineLabel: "a simple time trend",
    beatsBaseline: true,
    folds: 45,
  },
  gateReasons: [],
  reference: { ctl: 52, tsb: -4 },
};

const provisional = {
  ...calibrated,
  status: "provisional",
  statusLabel: "Provisional",
  confidence: "low",
  sessions: 18,
  slopePctPer10: 2.2,
  slopeInterval: [-1.1, 5.6],
  validation: { ...calibrated.validation, improvementPct: 4.2, beatsBaseline: false },
  gateReasons: ["prediction better than a simple trend", "a response distinguishable from none"],
};

const simulation = {
  available: true,
  days: 28,
  planned_sessions: 8,
  changes_applied: 1,
  current: { total_load: 720, peak_atl: 62, end_ctl: 53, min_tsb: -16 },
  proposed: { total_load: 610, peak_atl: 55, end_ctl: 50, min_tsb: -11 },
  delta: { total_load: -110, peak_atl: -7, end_ctl: -3, min_tsb: 5 },
  assumptions: ["Every planned session is completed exactly as written."],
};

describe("ResponseModelCard", () => {
  it("shows the slope with its interval and the out-of-sample result", () => {
    render(<ResponseModelCard model={calibrated} />);
    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.getByText("Calibrated")).toBeTruthy();
    expect(screen.getByText("+3.8% speed or power per heartbeat")).toBeTruthy();
    expect(screen.getByText("+2.1% to +5.5%")).toBeTruthy();
    expect(screen.getByText("+24.1%")).toBeTruthy();
  });

  it("does not present a provisional model as calibrated", () => {
    render(<ResponseModelCard model={provisional} />);
    expect(screen.getByText("Provisional")).toBeTruthy();
    expect(screen.queryByText("Calibrated")).toBeNull();
    expect(screen.getByText("needs prediction better than a simple trend")).toBeTruthy();
  });

  it("says when no slope is estimated instead of showing a blank", () => {
    render(<ResponseModelCard model={{ ...provisional, slopePctPer10: null, validation: null, gateReasons: [] }} />);
    expect(screen.getByText(/No personal slope is estimated yet/i)).toBeTruthy();
  });
});

describe("PlanSimulationCard", () => {
  it("compares the plan as written with the proposed change", () => {
    render(<PlanSimulationCard simulation={simulation} />);
    expect(screen.getByText("Plan simulation")).toBeTruthy();
    expect(screen.getByText("720")).toBeTruthy();
    expect(screen.getByText("610")).toBeTruthy();
    expect(screen.getByText("-110")).toBeTruthy();
    expect(screen.getByText(/1 proposed change applied/i)).toBeTruthy();
  });

  it("explains why nothing can be simulated rather than showing an empty table", () => {
    render(<PlanSimulationCard simulation={{ available: false, reason: "no_upcoming_sessions" }} />);
    expect(screen.getByText(/nothing to simulate/i)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});