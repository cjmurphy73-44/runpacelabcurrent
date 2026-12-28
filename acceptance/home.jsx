import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import HomeTrainingWorkspace from "../src/components/dashboard/HomeTrainingWorkspace";
import "../src/index.css";

const athlete = {
  id: "fixture-athlete-001",
  first_name: "Alex",
  current_ctl: 48,
  current_tsb: -4.5,
  vdot_estimate: 52,
  functional_threshold_pace_ms: 4.2,
};

function dateKey(offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const workouts = [
  { id: "run-1", date: dateKey(-1), sport: "running", duration_minutes: 42, distance_km: 8.1, load_source: "stream" },
  { id: "ride-1", date: dateKey(-2), sport: "cycling", duration_minutes: 55, distance_km: 24.2, load_source: "summary" },
];

function AcceptanceApp() {
  return (
    <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-5 sm:px-6 sm:py-8">
      <HomeTrainingWorkspace
        athlete={athlete}
        workouts={workouts}
        runningHistory={workouts}
        onWorkoutChanged={() => {}}
      />
    </main>
  );
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <MemoryRouter>
      <AcceptanceApp />
    </MemoryRouter>
  </React.StrictMode>
);
