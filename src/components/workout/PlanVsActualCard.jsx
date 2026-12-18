import React from "react";
import { Link } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { presentSavedTargets } from "@/lib/sessionPrescriptionPresentation";

// Session purpose, only where it is actually known. A workout without a recorded
// prescription reference is never assumed to have failed a planned session.
const NO_LINK_COPY = {
  none_on_date: "No planned session is saved for this date, so there is no target to compare against. That does not mean this workout missed its purpose.",
  ambiguous_multiple: "More than one planned session exists for this date, so none of them is assumed to be this workout's prescription.",
  sport_mismatch: "The planned session saved for this date is a different sport, so it is not compared with this workout.",
  already_completed: "The planned session saved for this date is already recorded against another workout.",
  missing_date: "This workout has no usable date, so no plan comparison is possible.",
  invalid_workout: "This workout cannot be matched to a planned session.",
  candidates_unavailable: "Saved planned sessions could not be read for this date.",
};

function Frame({ children }) {
  return (
    <Card>
      <CardContent className="space-y-3 pt-5 text-sm">{children}</CardContent>
    </Card>
  );
}

export default function PlanVsActualCard({ link, workout, planSession, instructions, allowNoLink = true }) {
  if (!link || link.state === "pending") return null;

  if (link.state === "linked") {
    const session = link.session || planSession;
    const execution = link.execution;
    return (
      <Frame>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-base font-semibold">Plan vs. actual</h2>
          <Button asChild size="sm" variant="outline">
            <Link to={`/calendar?date=${encodeURIComponent(session.date)}`}>View plan week</Link>
          </Button>
        </div>
        <p className="text-muted-foreground">
          {execution.plannedMinutes === null ? "Planned duration unavailable" : `${execution.plannedMinutes} min planned`}
          {execution.recordedMinutes !== null && ` · ${Math.round(execution.recordedMinutes)} min recorded`}
          {execution.differenceMinutes !== null && execution.differenceMinutes !== 0 &&
            ` · ${Math.abs(execution.differenceMinutes)} min ${execution.differenceMinutes > 0 ? "longer" : "shorter"}`}
        </p>
        {session.prescribed_intensity_zone &&
          <p className="text-muted-foreground">Planned intensity: {session.prescribed_intensity_zone}</p>}
        {!execution.sameSport &&
          <p className="text-xs text-muted-foreground">The planned and recorded sports differ. Intensity is shown only for comparable sports.</p>}
        {execution.comparisons.length > 0 && <dl className="grid gap-2 sm:grid-cols-2">
          {execution.comparisons.map((row) => <div key={row.label} className="rounded border border-border p-2">
            <dt className="font-medium">{row.label}</dt>
            <dd className="text-xs text-muted-foreground">Target {row.target} · {row.recorded ?? "Reliable workout average unavailable"}</dd>
          </div>)}
        </dl>}
        {execution.comparisons.length > 0 &&
          <p className="text-xs text-muted-foreground">Workout averages do not show which intervals met their targets.</p>}
        {instructions?.state === "available" && <details>
          <summary className="min-h-10 cursor-pointer font-medium">Saved session instructions</summary>
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            {instructions.steps.map((item) => <li key={item.key}>
              {item.name} · {item.duration}
              {item.targets.map((target) => <span key={target.label}> · {target.value}</span>)}
              {item.description && <p>{item.description}</p>}
            </li>)}
          </ol>
        </details>}
      </Frame>
    );
  }

  if (!allowNoLink) return null;

  const reason = link.state === "unavailable" ? "candidates_unavailable" : link.reason;
  const candidate = link.state === "unlinked_candidate" ? link.session : null;
  const targets = candidate ? presentSavedTargets(candidate) : [];

  return (
    <Frame>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-base font-semibold">Plan vs. actual</h2>
        <span className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground">
          No linked planned session
        </span>
      </div>
      <p className="text-muted-foreground">
        {NO_LINK_COPY[reason] || NO_LINK_COPY.none_on_date}
      </p>
      {candidate && <div className="rounded border border-border p-2">
        <p className="text-xs font-medium">Planned for this date, not linked to this workout</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {candidate.sport?.replace(/_/g, " ") || "Planned session"}
          {candidate.prescribed_duration_minutes ? ` · ${candidate.prescribed_duration_minutes} min planned` : ""}
          {candidate.prescribed_intensity_zone ? ` · ${candidate.prescribed_intensity_zone}` : ""}
        </p>
        {targets.length > 0 && <p className="mt-1 text-xs text-muted-foreground">
          {targets.map((target) => `${target.label} ${target.value}`).join(" · ")}
        </p>}
        <p className="mt-1 text-[11px] text-muted-foreground">No match or mismatch is judged, because the link is not recorded.</p>
      </div>}
      {workout?.date && <Link to={`/calendar?date=${encodeURIComponent(workout.date)}`}
        className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline">
        Open this week in the calendar
      </Link>}
    </Frame>
  );
}