import { beforeEach, describe, expect, it, vi } from "vitest";
import { trackWorkoutIngestion } from "../workoutIngestionAnalytics";
import { saveManualWorkout } from "../../services/manualWorkout";

const sdk = vi.hoisted(() => ({
  functions: { invoke: vi.fn() },
  analytics: { track: vi.fn() },
}));
vi.mock("@/api/base44Client", () => ({ base44: sdk }));

beforeEach(() => vi.resetAllMocks());

describe("workout ingestion analytics", () => {
  it("records a file receipt with a count and no workout identifiers", () => {
    trackWorkoutIngestion("file", 4);
    expect(sdk.analytics.track).toHaveBeenCalledExactlyOnceWith({
      eventName: "workout_ingested", properties: { source: "file", saved_count: 4 },
    });
  });

  it("skips duplicate-only and unconfirmed batches", () => {
    for (const count of [0, undefined, "1", 1.5]) trackWorkoutIngestion("file", count);
    expect(sdk.analytics.track).not.toHaveBeenCalled();
  });

  it("records a manual save only after the backend confirms its receipt", async () => {
    sdk.functions.invoke.mockResolvedValueOnce({ data: { success: true } });
    await expect(saveManualWorkout({ athlete_id: "athlete" })).rejects.toThrow("could not be confirmed");
    expect(sdk.analytics.track).not.toHaveBeenCalled();

    const receipt = { success: true, workout_session: { id: "workout" } };
    sdk.functions.invoke.mockResolvedValueOnce({ data: receipt });
    sdk.analytics.track.mockImplementationOnce(() => { throw new Error("analytics offline"); });
    await expect(saveManualWorkout({ athlete_id: "athlete" })).resolves.toEqual(receipt);
    expect(sdk.analytics.track).toHaveBeenCalledExactlyOnceWith({
      eventName: "workout_ingested", properties: { source: "manual", saved_count: 1 },
    });
  });
});
