import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Imports from "@/pages/Imports";

const state = vi.hoisted(() => ({
  user: null,
  profiles: { get: vi.fn(), filter: vi.fn() },
}));

vi.mock("@/api/base44Client", () => ({ base44: { entities: { AthleteProfile: state.profiles } } }));
vi.mock("@/lib/AuthContext", () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock("@/lib/profileLinkage", () => ({ ensureProfileLinked: vi.fn() }));
vi.mock("@/components/dashboard/OnboardingFlow", () => ({ default: () => <p>Set up athlete</p> }));
vi.mock("@/components/dashboard/BulkWorkoutImport", () => ({ default: ({ athleteId }) => <p>Imports for {athleteId}</p> }));
vi.mock("@/components/imports/OcrDropzone", () => ({ default: () => null }));
vi.mock("@/components/imports/RecoveryImportSection", () => ({ default: () => null }));
vi.mock("@/components/imports/WebhookSyncPanel", () => ({ default: () => null }));
vi.mock("@/components/imports/LabResultsImport", () => ({ default: () => null }));
vi.mock("@/components/settings/GarminIntegration", () => ({ default: () => null }));
vi.mock("@/components/settings/StravaIntegration", () => ({ default: () => null }));
vi.mock("@/components/settings/CorosIntegration", () => ({ default: () => null }));
vi.mock("@/components/workout/ManualWorkoutModal", () => ({ default: () => null }));

function openImports() {
  const queryClient = new QueryClient();
  const page = () => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><Imports /></MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(page());
  return () => view.rerender(page());
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe("Imports athlete identity", () => {
  it("opens imports for the verified profile returned in an SDK envelope", async () => {
    state.user = { id: "owner", data: { verified_athlete_profile_id: "linked" } };
    state.profiles.get.mockResolvedValue({ data: { id: "linked" } });
    openImports();
    expect(await screen.findByText("Imports for linked")).toBeTruthy();
    expect(screen.queryByText("Set up athlete")).toBeNull();
    expect(state.profiles.filter).not.toHaveBeenCalled();
  });

  it("shows retry when an existing profile cannot be confirmed", async () => {
    state.user = { id: "owner", data: { verified_athlete_profile_id: "missing" } };
    state.profiles.get.mockRejectedValue(new Error("Not available"));
    state.profiles.filter.mockResolvedValue({ data: [] });
    openImports();
    expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByText("Set up athlete")).toBeNull();
  });

  it("clears the previous athlete immediately on account switch", async () => {
    state.user = { id: "one", data: { verified_athlete_profile_id: "linked" } };
    state.profiles.get.mockResolvedValue({ id: "linked" });
    const refresh = openImports();
    expect(await screen.findByText("Imports for linked")).toBeTruthy();
    state.user = { id: "new" };
    state.profiles.filter.mockResolvedValue([]);
    refresh();
    expect(screen.queryByText("Imports for linked")).toBeNull();
    expect(await screen.findByText("Set up athlete")).toBeTruthy();
  });
});
