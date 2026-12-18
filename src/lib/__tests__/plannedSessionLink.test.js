import { describe, it, expect } from "vitest";
import { resolvePlannedSessionLink } from "../plannedSessionLink";

const workout = {
  id: "w1", athlete_id: "a1", sport: "running", date: "2026-12-01",
  training_plan_session_id: "s1", duration_minutes: 42,
};
const session = {
  id: "s1", athlete_id: "a1", sport: "running", date: "2026-12-01",
  prescribed_duration_minutes: 40, target_hr_low: 140, target_hr_high: 155,
  prescribed_intensity_zone: "Z2 endurance",
};
const candidate = (overrides = {}) => ({
  id: "c1", athlete_id: "a1", sport: "running", date: "2026-12-01", ...overrides,
});

describe("planned session linking", () => {
  it("trusts a recorded prescription reference and explains the match", () => {
    const link = resolvePlannedSessionLink({ workout, recordedSession: session, candidates: [] });
    expect(link.state).toBe("linked");
    expect(link.execution.plannedMinutes).toBe(40);
    expect(link.execution.sameSport).toBe(true);
  });

  it("does not link a recorded session that belongs to another athlete", () => {
    const link = resolvePlannedSessionLink({
      workout, recordedSession: { ...session, athlete_id: "someone-else" }, candidates: [],
    });
    expect(link.state).toBe("no_link");
    expect(link.reason).toBe("none_on_date");
  });

  it("reports a missing date instead of guessing", () => {
    expect(resolvePlannedSessionLink({
      workout: { ...workout, date: "not-a-date" }, candidates: [],
    })).toMatchObject({ state: "no_link", reason: "missing_date" });
  });

  it("stays pending until the date lookup resolves, then reports unavailability", () => {
    expect(resolvePlannedSessionLink({ workout: { ...workout, training_plan_session_id: null } }))
      .toMatchObject({ state: "pending" });
    expect(resolvePlannedSessionLink({
      workout: { ...workout, training_plan_session_id: null }, candidates: null,
    })).toMatchObject({ state: "unavailable", reason: "candidates_unavailable" });
  });

  it("never links on date alone when several same-sport sessions exist", () => {
    const link = resolvePlannedSessionLink({
      workout: { ...workout, training_plan_session_id: null },
      candidates: [candidate({ id: "c1" }), candidate({ id: "c2" })],
    });
    expect(link).toMatchObject({ state: "no_link", reason: "ambiguous_multiple" });
  });

  it("does not compare across sports", () => {
    const link = resolvePlannedSessionLink({
      workout: { ...workout, training_plan_session_id: null },
      candidates: [candidate({ sport: "cycling" })],
    });
    expect(link).toMatchObject({ state: "no_link", reason: "sport_mismatch" });
  });

  it("excludes a session already recorded against another workout", () => {
    const link = resolvePlannedSessionLink({
      workout: { ...workout, training_plan_session_id: null },
      candidates: [candidate({ completed_workout_id: "another-workout" })],
    });
    expect(link).toMatchObject({ state: "no_link", reason: "already_completed" });
  });

  it("offers a single same-sport session on the date as context only", () => {
    const link = resolvePlannedSessionLink({
      workout: { ...workout, training_plan_session_id: null },
      candidates: [candidate({ id: "c9" })],
    });
    expect(link.state).toBe("unlinked_candidate");
    expect(link.session.id).toBe("c9");
  });

  it("ignores candidates from another date or athlete", () => {
    const link = resolvePlannedSessionLink({
      workout: { ...workout, training_plan_session_id: null },
      candidates: [candidate({ date: "2026-11-30" }), candidate({ athlete_id: "a2" })],
    });
    expect(link).toMatchObject({ state: "no_link", reason: "none_on_date" });
  });

  it("reports an invalid workout reference without a lookup", () => {
    expect(resolvePlannedSessionLink({ workout: { id: "w1" } }))
      .toMatchObject({ state: "no_link", reason: "invalid_workout" });
  });
});