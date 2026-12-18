import { workoutLoadPresentation } from "./workoutLoadPresentation";

// Athlete-facing session measurements. Every row is either a stored value with
// its provenance or an explicit "not recorded" state. Nothing here is derived
// from an average or interpolated across missing samples.
const POWER_SPORTS = Object.freeze([
  "cycling", "mountain_biking", "e_bike", "rowing", "cross_country_skiing", "triathlon",
]);

const bounded = (value, min, max) =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

const notRecorded = (key, label, note) =>
  ({ key, label, value: "Not recorded", note, state: "not_recorded" });

export function sessionMeasurements(workout, { calories = null } = {}) {
  if (!workout || typeof workout !== "object") {
    return { metrics: [], gaps: [{ key: "session", reason: "no_session" }] };
  }

  const metrics = [];

  const avgHr = bounded(workout.avg_hr, 40, 240) ? Math.round(workout.avg_hr) : null;
  metrics.push(avgHr !== null
    ? { key: "avg_hr", label: "Average HR", value: `${avgHr} bpm`, state: "recorded" }
    : notRecorded("avg_hr", "Average HR", "No usable heart-rate average was saved for this session."));

  const maxHr = bounded(workout.max_hr, 40, 260) ? Math.round(workout.max_hr) : null;
  metrics.push(maxHr !== null
    ? { key: "max_hr", label: "Max HR", value: `${maxHr} bpm`, state: "recorded" }
    : notRecorded("max_hr", "Max HR", "No usable peak heart rate was saved for this session."));

  const power = bounded(workout.avg_power, 1, 2500) ? Math.round(workout.avg_power) : null;
  if (power !== null) {
    metrics.push({
      key: "power", label: "Average power", value: `${power} W`, state: "recorded",
      note: "Device-recorded power for this session.",
    });
  } else if (POWER_SPORTS.includes(workout.sport)) {
    metrics.push(notRecorded("power", "Average power", "No power sensor data was saved for this session."));
  }

  const load = workoutLoadPresentation(workout);
  metrics.push(load.amount === "Load unavailable"
    ? notRecorded("load", "Training load", "No verified heart-rate load or stress estimate is available.")
    : { key: "load", label: "Training load", value: load.amount, state: "recorded", note: load.label });

  if (calories && bounded(calories.kcal, 1, 20000)) {
    metrics.push({
      key: "energy", label: "Energy", value: `${Math.round(calories.kcal)} kcal`, state: "recorded",
      note: calories.basis || (calories.source === "device" ? "Device reported"
        : calories.source === "manual" ? "Manually entered" : "Estimated"),
    });
  }

  // Elevation gain is not part of the stored session summary. Reporting a number
  // would mean deriving one from altitude samples that are not always present,
  // so it is documented as a gap instead of being invented.
  const gaps = [{
    key: "elevation",
    label: "Elevation gain",
    reason: "not_stored",
    detail: "Elevation gain is not stored on the session summary, so it is not shown.",
  }];

  return { metrics, gaps };
}