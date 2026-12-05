import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import BulkWorkoutImport from "../BulkWorkoutImport";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/api/base44Client", () => ({
  base44: { functions: { invoke } },
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("links a confirmed workout from a partial batch and retries load without uploading again", async () => {
  invoke
    .mockResolvedValueOnce({ data: {
      success: false, created_count: 1, workout_session_id: "saved-1",
      errors: [{ file_name: "invalid.fit", error: "Invalid workout file" }],
    } })
    .mockResolvedValueOnce({ data: { success: true, created_count: 0, duplicate_count: 1, errors: [] } })
    .mockRejectedValueOnce(new Error("load unavailable"))
    .mockResolvedValueOnce({ data: { success: true } });

  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const { container } = render(
    <QueryClientProvider client={client}><MemoryRouter><BulkWorkoutImport athleteId="athlete-1" /></MemoryRouter></QueryClientProvider>,
  );
  const files = Array.from({ length: 2 }, (_, index) => new File(["FIT"], `${index}.fit`));
  fireEvent.change(container.querySelector('input[type="file"]'), { target: { files } });
  fireEvent.click(screen.getByRole("button", { name: /import 2 file/i }));

  expect((await screen.findByRole("link", { name: "Review imported workout" })).getAttribute("href")).toBe("/workouts/saved-1");
  expect(screen.getByText("Invalid workout file")).toBeTruthy();
  expect(invoke).toHaveBeenNthCalledWith(1, "bulkIngestWorkouts", {
    athlete_id: "athlete-1", file: files[0], sport: "running",
  });
  expect(invoke.mock.calls.map(([name]) => name)).toEqual([
    "bulkIngestWorkouts", "bulkIngestWorkouts", "recalculateCTLATLTSB",
  ]);
  fireEvent.click(await screen.findByRole("button", { name: "Retry training load" }));
  await screen.findByText("Training load updated.");
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["athlete-understanding-readonly-v5"] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["workout-history"] });
  expect(invoke).toHaveBeenLastCalledWith("recalculateCTLATLTSB", { athlete_id: "athlete-1" });
});

it("keeps importing other files when one upload fails and links each saved workout", async () => {
  invoke
    .mockRejectedValueOnce(new Error("provider unavailable"))
    .mockResolvedValueOnce({ data: { success: true, created_count: 1, saved_workouts: [
      { id: "summary-1", date: "2026-11-27", sport: "trail_running", summary_only: true },
    ] } })
    .mockResolvedValueOnce({ data: { success: true, created_count: 1, saved_workouts: [
      { id: "recording-2", date: "2026-11-29", sport: "cycling", summary_only: false },
    ] } })
    .mockResolvedValueOnce({ data: { success: true } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={client}><MemoryRouter><BulkWorkoutImport athleteId="athlete-1" /></MemoryRouter></QueryClientProvider>,
  );
  const files = ["failed.fit", "summary.fit", "ride.fit"].map(name => new File(["FIT"], name));
  fireEvent.change(container.querySelector('input[type="file"]'), { target: { files } });
  fireEvent.click(screen.getByRole("button", { name: /import 3 file/i }));
  const links = await screen.findAllByRole("link", { name: "Review workout" });
  expect(links.map(link => link.getAttribute("href"))).toEqual([
    "/workouts/summary-1#recording", "/workouts/recording-2",
  ]);
  expect(screen.getByText("Summary saved")).toBeTruthy();
  expect(screen.getByText("Import could not be confirmed. Check Workouts before retrying.")).toBeTruthy();
  expect(invoke.mock.calls.slice(0, 3).map(([, input]) => input.file.name)).toEqual(["failed.fit", "summary.fit", "ride.fit"]);
});
