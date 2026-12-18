import React from "react";
import { sessionMeasurements } from "@/lib/workoutReport";

// Primary session numbers, visible without any interaction. Time, distance and
// pace or speed lead the review card above; this adds the remaining measurements
// with their source, and says plainly when something was not recorded.
export default function WorkoutReportSummary({ workout, calories }) {
  const { metrics } = sessionMeasurements(workout, { calories });
  if (!metrics.length) return null;

  return (
    <section aria-labelledby="session-measurements-title" className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="session-measurements-title" className="font-heading text-base font-semibold">Session measurements</h2>
        <p className="text-xs text-muted-foreground">Each value shows its source, or that it was not recorded.</p>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {metrics.map((metric) => (
          <div key={metric.key} className="min-w-0 rounded-lg bg-secondary/35 p-3">
            <dt className="text-xs text-muted-foreground">{metric.label}</dt>
            <dd className={`mt-1 break-words font-heading tabular-nums ${
              metric.state === "not_recorded"
                ? "text-sm font-medium text-muted-foreground"
                : "text-lg font-semibold"
            }`}>{metric.value}</dd>
            {metric.note && (
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{metric.note}</p>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}