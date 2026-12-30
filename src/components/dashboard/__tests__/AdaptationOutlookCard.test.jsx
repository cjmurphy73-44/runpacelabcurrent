import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdaptationOutlookCard from "../AdaptationOutlookCard";
import { presentEvidenceCoverage } from "@/lib/adaptationPresentation";

const mocks = vi.hoisted(() => ({ filter: vi.fn(), invoke: vi.fn() }));

vi.mock("@/api/base44Client", () => ({
  base44: {
    entities: { AthleteAdaptation: { filter: mocks.filter } },
    functions: { invoke: mocks.invoke },
  },
}));

const record = (over = {}) => ({
  id: "aa1",
  athlete_id: "a1",
  as_of: "2026-12-09",
  window_start: "2026-09-15",
  window_end: "2026-12-13",
  status: "complete",
  state: "progressing",
  confidence: "high",
  headline: "Performance is responding: speed or power per heartbeat up 4.2% across matched recorded sessions.",
  summary: "Speed per heartbeat rose 4.2% between matched recorded sessions while weekly load rose 12%.",
  explanation: "Speed per heartbeat rose 4.2% between matched recorded sessions while weekly load rose 12%.",
  signals: [
    {
      key: "consistency",
      label: "Consistency",
      value: 4.2,
      unit: "sessions/wk",
      trend: "improving",
      provenance: "calculated",
      text: "4.2 recorded sessions per week over the last four completed weeks, against 3.4 before.",
    },
    {
      key: "performance",
      label: "Measured response",
      value: 4.2,
      unit: "running m/s per bpm",
      trend: "improving",
      provenance: "measured",
      text: "Speed per heartbeat is +4.2% between 4 earlier and 5 recent matched recorded sessions.",
    },
  ],
  working: [{ text: "Speed per heartbeat is +4.2% across 5 matched recorded sessions.", basis: "performance.ef_delta_pct", provenance: "measured" }],
  not_working: [{ text: "Load is climbing 12% per week.", basis: "load.progression_risk", provenance: "calculated" }],
  evidence_gaps: ["Recovery was recorded on 2 of the last 14 days, so recovery pacing cannot be assessed."],
  evidence_coverage: {
    training: { status: "adequate", observed: 8, required: 6, window_weeks: 12 },
    performance: { status: "limited", observed_recent: 2, observed_prior: 4, required_per_block: 3, reason: "insufficient_sessions" },
    recovery: { status: "limited", observed: 2, required: 4, window_days: 14 },
    adherence: { status: "not_linked", observed: 0, required: 4, has_active_plan: false },
  },
  what_would_change_it: ["A fall in speed per heartbeat at the same effort would change this reading."],
  weekly_history: [
    { week_start: "2026-11-30", status: "complete", headline: "Five sessions recorded." },
    { week_start: "2026-11-23", status: "complete", headline: "Four sessions recorded." },
  ],
  proposal: {
    decision: "progress",
    warranted: true,
    headline: "Progress the next easy session",
    summary: "Performance is measurably responding and completion is holding.",
    confidence: "high",
    proposals: [],
    evidence: [],
    trade_offs: [],
    limitations: [],
    no_change_reason: null,
  },
  generated_at: new Date().toISOString(),
  ...over,
});

const renderCard = () =>
  render(
    <MemoryRouter>
      <AdaptationOutlookCard athleteId="a1" />
    </MemoryRouter>,
  );

beforeEach(() => {
  mocks.filter.mockReset();
  mocks.invoke.mockReset();
});

afterEach(cleanup);

describe("Training response card", () => {
  it("leads with the direction and its confidence", async () => {
    mocks.filter.mockResolvedValue({ items: [record()], has_more: false });
    renderCard();

    expect(await screen.findByText("Progressing")).toBeTruthy();
    expect(screen.getByText("high confidence")).toBeTruthy();
    expect(screen.getByText(/Performance is responding/)).toBeTruthy();
  });

  it("separates measured response from calculated signals", async () => {
    mocks.filter.mockResolvedValue({ items: [record()], has_more: false });
    renderCard();

    expect(await screen.findByText("Measured response")).toBeTruthy();
    expect(screen.getAllByText("Measured").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Calculated").length).toBeGreaterThan(0);
    expect(screen.getByText("+4.2%")).toBeTruthy();
  });

  it("shows what is working, what is not, and what it cannot see", async () => {
    mocks.filter.mockResolvedValue({ items: [record()], has_more: false });
    renderCard();

    expect(await screen.findByText("What is working")).toBeTruthy();
    expect(screen.getByText("What is not working")).toBeTruthy();
    expect(screen.getByText("What this assessment cannot see")).toBeTruthy();
    expect(screen.getByText(/2 of the last 14 days/)).toBeTruthy();
    expect(screen.getByText("What would change this reading")).toBeTruthy();
  });

  it("shows four independent evidence coverage domains without a composite score", async () => {
    mocks.filter.mockResolvedValue({ items: [record()], has_more: false });
    renderCard();

    expect(await screen.findByText("Evidence coverage")).toBeTruthy();
    expect(screen.getByText("Training history")).toBeTruthy();
    expect(screen.getByText("Comparable performance")).toBeTruthy();
    expect(screen.getByText("Recovery data")).toBeTruthy();
    expect(screen.getByText("Plan adherence")).toBeTruthy();
    expect(screen.getByText("Adequate")).toBeTruthy();
    expect(screen.getAllByText("Limited").length).toBeGreaterThan(0);
    expect(screen.getByText("Not linked")).toBeTruthy();
    expect(screen.getByText(/not a combined score/i)).toBeTruthy();
  });

  it("does not invent coverage when an older record has no coverage object", () => {
    expect(presentEvidenceCoverage(undefined)).toEqual([]);
    expect(presentEvidenceCoverage({})).toEqual([]);
  });

  it("links to the plan for the proposed adjustment", async () => {
    mocks.filter.mockResolvedValue({ items: [record()], has_more: false });
    renderCard();

    expect(await screen.findByText("Progress the next easy session")).toBeTruthy();
    const link = screen.getByRole("link", { name: /Review in your plan/i });
    expect(link.getAttribute("href")).toBe("/plan");
  });

  it("builds the first assessment from the dashboard", async () => {
    mocks.filter.mockResolvedValue({ items: [], has_more: false });
    mocks.invoke.mockResolvedValue({ data: { success: true, cached: false, adaptation: record() } });
    renderCard();

    fireEvent.click(await screen.findByRole("button", { name: /build my training response/i }));

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("athleteAdaptation", expect.objectContaining({ athlete_id: "a1" })),
    );
    expect(await screen.findByText("Progressing")).toBeTruthy();
  });

  it("shows the plan gate instead of an assessment for a free athlete", async () => {
    mocks.filter.mockResolvedValue({ items: [], has_more: false });
    mocks.invoke.mockResolvedValue({ data: { gated: true, plan: "free" } });
    renderCard();

    fireEvent.click(await screen.findByRole("button", { name: /build my training response/i }));
    expect(await screen.findByText(/part of Pro/i)).toBeTruthy();
  });

  it("reports an uncertain reading honestly", async () => {
    mocks.filter.mockResolvedValue({
      items: [record({ state: "uncertain", confidence: "low", headline: "The recorded evidence does not establish a direction yet." })],
      has_more: false,
    });
    renderCard();

    expect(await screen.findByText("Uncertain")).toBeTruthy();
    expect(screen.getByText("low confidence")).toBeTruthy();
  });
});