import { describe, it, expect } from "vitest";
import { sessionMeasurements } from "../workoutReport";

const byKey = (metrics) => Object.fromEntries(metrics.map((metric) => [metric.key, metric]));

describe("athlete-facing session measurements", () => {
  it("shows recorded heart rate and load with its provenance", () => {
    const m = byKey(sessionMeasurements({
      sport: "running", avg_hr: 144, max_hr: 171, session_trimp: 80, load_source: "summary",
    }).metrics);
    expect(m.avg_hr.value).toBe("144 bpm");
    expect(m.max_hr.value).toBe("171 bpm");
    expect(m.load.value).toBe("80 TRIMP");
    expect(m.load.note).toBe("Estimated from summary");
    expect(m.power).toBeUndefined();
  });

  it("marks a power sport without sensor data as not recorded", () => {
    const m = byKey(sessionMeasurements({ sport: "cycling", avg_hr: 130 }).metrics);
    expect(m.power).toMatchObject({ state: "not_recorded", value: "Not recorded" });
    expect(m.power.note).toMatch(/power sensor/i);
  });

  it("shows recorded power when the session carries it, whatever the sport", () => {
    const m = byKey(sessionMeasurements({ sport: "running", avg_power: 310 }).metrics);
    expect(m.power.value).toBe("310 W");
  });

  it("rejects impossible values instead of displaying them", () => {
    const m = byKey(sessionMeasurements({
      sport: "running", avg_hr: 900, max_hr: 10, session_trimp: 0,
    }).metrics);
    expect(m.avg_hr.state).toBe("not_recorded");
    expect(m.max_hr.state).toBe("not_recorded");
    expect(m.load).toMatchObject({ state: "not_recorded", value: "Not recorded" });
  });

  it("documents elevation as a gap rather than inventing a number", () => {
    const { metrics, gaps } = sessionMeasurements({ sport: "running", avg_hr: 140 });
    expect(metrics.some((metric) => metric.key === "elevation")).toBe(false);
    expect(gaps).toMatchObject([{ key: "elevation", reason: "not_stored" }]);
  });

  it("includes energy only when a calorie value exists", () => {
    const withEnergy = byKey(sessionMeasurements({ sport: "running" }, {
      calories: { kcal: 420, source: "device" },
    }).metrics);
    expect(withEnergy.energy.value).toBe("420 kcal");
    expect(withEnergy.energy.note).toBe("Device reported");
    const without = byKey(sessionMeasurements({ sport: "running" }).metrics);
    expect(without.energy).toBeUndefined();
  });

  it("returns nothing for a missing session", () => {
    expect(sessionMeasurements(null)).toEqual({
      metrics: [], gaps: [{ key: "session", reason: "no_session" }],
    });
  });
});