import { describe, expect, it } from "vitest";
import { summarizeRecordingWindows } from "../../../base44/shared/recordingWindows.js";
import { recordingIntervals } from "../recordingIntervals";

function syntheticWorkout(count = 1201, distance = true) {
  return {
    duration_seconds: count - 1,
    streams: Array.from({ length: count }, (_, time) => ({
      time,
      heart_rate: time < 600 ? 120 : 150,
      distance: distance ? time * 5 : null,
      speed: distance ? 5 : null,
    })),
  };
}
describe("verified time-based recording intervals", () => {
  it("produces measured 10-minute windows with HR, distance and speed", () => {
    const result = recordingIntervals(syntheticWorkout());
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ startSeconds: 0, durationSeconds: 600, distanceKm: 3, avgSpeedKmh: 18 });
    expect(result[1]).toMatchObject({ startSeconds: 600, durationSeconds: 600, distanceKm: 3, avgSpeedKmh: 18, avgHr: 150 });
  });
  it("does not invent distance or speed when no distance/speed channel exists", () => {
    const rows = recordingIntervals(syntheticWorkout(601, false));
    expect(rows[0]).toMatchObject({ distanceKm: null, avgSpeedKmh: null });
    expect(rows[0].avgHr).toBeGreaterThan(0);
  });
  it("preserves measured zero power and leaves incomplete power windows unavailable", () => {
    const workout = syntheticWorkout();
    workout.streams = workout.streams.map(point => ({
      ...point, power: point.time <= 600 ? 0 : point.time > 1150 ? 250 : null,
    }));
    const rows = recordingIntervals(workout);
    expect(rows[0].avgPowerWatts).toBe(0);
    expect(rows[1].avgPowerWatts).toBeNull();
  });

  it("uses observed distance time for pace and keeps channel coverage independent", () => {
    const stream = syntheticWorkout(601).streams
      .filter(point => point.time < 211 || point.time > 299)
      .map(point => ({ ...point, heart_rate: null, power: 210 }));
    const [interval] = summarizeRecordingWindows(stream);
    expect(interval).toMatchObject({
      durationSeconds: 600, distanceCoverage: 0.85, hrCoverage: 0, powerCoverage: 0.85,
      distanceKm: 2.55, avgSpeedKmh: 18, avgHr: null, avgPowerWatts: 210,
    });
  });

  it.each([null, 2])("rejects malformed or out-of-order sample times (%s)", time => {
    const stream = syntheticWorkout(601).streams;
    stream[4].time = time;
    expect(summarizeRecordingWindows(stream)).toEqual([]);
  });

  it("rejects summary or sparse telemetry and unsupported windows", () => {
    expect(recordingIntervals({ duration_seconds: 3600, streams: [{ time: 0, heart_rate: 150 }] })).toEqual([]);
    expect(recordingIntervals(syntheticWorkout(), 700)).toEqual([]);
  });
  it("does not bridge recording gaps or count missing HR as zero", () => {
    const session = syntheticWorkout(601);
    session.streams = session.streams.filter(p => p.time < 200 || p.time > 400);
    const rows = recordingIntervals(session);
    expect(rows[0].hrCoverage).toBeLessThan(0.8);
    expect(rows[0].avgHr).toBeNull();
  });
});
