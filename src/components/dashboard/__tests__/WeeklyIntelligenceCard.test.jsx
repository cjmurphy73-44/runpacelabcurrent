import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WeeklyIntelligenceCard from "../WeeklyIntelligenceCard";
import { todayLocalISO, weekStartOf, weekWindow } from "@/lib/weeklySynthesis";

const mocks = vi.hoisted(() => ({ filter: vi.fn(), invoke: vi.fn() }));

vi.mock("@/api/base44Client", () => ({
  base44: {
    entities: { WeeklySynthesis: { filter: mocks.filter } },
    functions: { invoke: mocks.invoke },
  },
}));

const currentWeek = weekWindow(weekStartOf(todayLocalISO()));

const record = (over = {}) => ({
  id: "ws1",
  athlete_id: "a1",
  week_start: currentWeek.start,
  week_end: currentWeek.end,
  status: "complete",
  source: "llm_screened",
  headline: "Training volume is below baseline as the week remains in progress.",
  narrative: "One session is recorded so far this week.",
  completed_vs_planned:
    "Your active plan has no sessions scheduled for this week, so completion is not assessed. 1 session recorded.",
  load_trend: "The daily load of 32.1 is currently trending 40% below the baseline daily load of 53.1.",
  recovery_pace: "Readiness averaged 55 across 3 days of reporting.",
  improving: [{ text: "Heart-rate coverage was complete.", basis: "totals.verified_load_share_pct" }],
  attention: [{ text: "No planned sessions are on the calendar.", basis: "plan.active_plan" }],
  next_week: [
    {
      action: "Put this week's sessions on the calendar from your active plan.",
      basis: "plan.active_plan",
      kind: "inference",
    },
    { action: "Keep the next session easy.", basis: "load_state.form_state", kind: "observation" },
  ],
  evidence_gaps: ["This week is in progress (day 3 of 7); totals are partial."],
  top_sessions: [{ date: currentWeek.dates[1], sport: "running", share_pct: 100, measured: true }],
  sample: {
    sessions: 1,
    minutes: 43.5,
    load: 96.4,
    load_per_day: 32.1,
    baseline_load_per_day: 53.1,
    delta_load_per_day_pct: -40,
    verified_load_share_pct: 100,
    baseline_weeks_with_data: 4,
    baseline_sufficient: true,
    recovery_days: 3,
    readiness_avg: 55,
    plan_available: false,
    plan_active: true,
    plan_planned: 0,
    plan_completed: 0,
    week_partial: true,
    days_elapsed: 3,
  },
  generated_at: new Date().toISOString(),
  ...over,
});

const renderCard = () =>
  render(
    <MemoryRouter>
      <WeeklyIntelligenceCard athleteId="a1" />
    </MemoryRouter>,
  );

beforeEach(() => {
  mocks.filter.mockReset();
  mocks.invoke.mockReset();
});

afterEach(cleanup);

describe("Weekly intelligence card", () => {
  it("leads with the verdict and one number per section", async () => {
    mocks.filter.mockResolvedValue({ items: [record()], has_more: false });
    renderCard();

    expect(
      await screen.findByText("Training volume is below baseline as the week remains in progress."),
    ).toBeTruthy();
    expect(screen.getByText("96")).toBeTruthy();
    expect(screen.getByText("55")).toBeTruthy();
    expect(screen.getByText("readiness, 3 days")).toBeTruthy();
    expect(screen.getByText("no plan sessions")).toBeTruthy();
  });

  it("keeps the refresh control accessible at a mobile-sized tap target", async () => {
    mocks.filter.mockResolvedValue({ items: [record()], has_more: false });
    renderCard();

    const refresh = await screen.findByRole("button", { name: "Refresh this week's summary" });
    expect(refresh.className).toContain("min-h-11");
    expect(refresh.className).toContain("min-w-11");
  });

  it("visually separates what was recorded from what is inferred", async () => {
    mocks.filter.mockResolvedValue({ items: [record()], has_more: false });
    renderCard();

    expect(await screen.findByText("From your data")).toBeTruthy();
    expect(screen.getByText("Inference")).toBeTruthy();
    expect(screen.getByText("Holding up")).toBeTruthy();
    expect(screen.getByText("Worth watching")).toBeTruthy();
  });

  it("states what the week does not tell us", async () => {
    mocks.filter.mockResolvedValue({ items: [record()], has_more: false });
    renderCard();

    expect(await screen.findByText("What this week does not tell us")).toBeTruthy();
    expect(screen.getByText(/day 3 of 7/)).toBeTruthy();
  });

  it("builds the first report from the dashboard and shows it in place", async () => {
    mocks.filter.mockResolvedValue({ items: [], has_more: false });
    mocks.invoke.mockResolvedValue({ data: { success: true, cached: false, synthesis: record() } });
    renderCard();

    fireEvent.click(await screen.findByRole("button", { name: /build this week's summary/i }));

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        "weeklySynthesis",
        expect.objectContaining({ athlete_id: "a1" }),
      ),
    );
    expect(
      await screen.findByText("Training volume is below baseline as the week remains in progress."),
    ).toBeTruthy();
  });

  it("shows the plan gate instead of a report for a free athlete", async () => {
    mocks.filter.mockResolvedValue({ items: [], has_more: false });
    mocks.invoke.mockResolvedValue({ data: { gated: true, plan: "free" } });
    renderCard();

    fireEvent.click(await screen.findByRole("button", { name: /build this week's summary/i }));
    expect(await screen.findByText(/part of Pro/i)).toBeTruthy();
  });

  it("keeps the rate limit visible without pretending a report exists", async () => {
    mocks.filter.mockResolvedValue({ items: [], has_more: false });
    mocks.invoke.mockResolvedValue({ data: { rateLimited: true } });
    renderCard();

    fireEvent.click(await screen.findByRole("button", { name: /build this week's summary/i }));
    expect(await screen.findByText(/reached today's weekly synthesis limit/i)).toBeTruthy();
  });
});