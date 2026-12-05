// One sport vocabulary for every picker and label in the app.
// Values must match base44/shared/workoutSports.ts and the WorkoutSession entity enum.
export const SPORT_OPTIONS = [
  { value: "running", label: "Run" },
  { value: "trail_running", label: "Trail run" },
  { value: "walking", label: "Walk" },
  { value: "hiking", label: "Hike" },
  { value: "cycling", label: "Bike" },
  { value: "mountain_biking", label: "Mountain bike" },
  { value: "e_bike", label: "E-bike" },
  { value: "swimming", label: "Swim" },
  { value: "rowing", label: "Row" },
  { value: "kayaking", label: "Kayak / paddle" },
  { value: "cross_country_skiing", label: "Cross-country ski" },
  { value: "downhill_skiing", label: "Ski" },
  { value: "snowboarding", label: "Snowboard" },
  { value: "strength", label: "Strength" },
  { value: "yoga", label: "Yoga / mobility" },
  { value: "elliptical", label: "Elliptical" },
  { value: "stair_climbing", label: "Stairs" },
  { value: "tennis", label: "Tennis / racket" },
  { value: "soccer", label: "Football" },
  { value: "climbing", label: "Climbing" },
  { value: "boxing", label: "Boxing / martial arts" },
  { value: "triathlon", label: "Multisport" },
  { value: "other", label: "Other" },
];

export const SPORT_VALUES = SPORT_OPTIONS.map((o) => o.value);

const LABELS = Object.fromEntries(SPORT_OPTIONS.map((o) => [o.value, o.label]));

// Readable name for a stored sport value, including legacy values written before the
// vocabulary was widened.
export function sportLabel(value) {
  if (!value) return "Activity";
  return LABELS[value] || String(value).replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}