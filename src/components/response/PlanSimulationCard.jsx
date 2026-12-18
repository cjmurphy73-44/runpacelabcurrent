import React from "react";
import { GitCompare } from "lucide-react";

function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? String(Math.round(value * 10) / 10) : "—";
}

function Row({ label, current, proposed }) {
  const delta = typeof current === "number" && typeof proposed === "number" ? proposed - current : null;
  return (
    <tr className="border-b border-border/60 last:border-b-0">
      <th scope="row" className="py-1.5 pr-2 text-left text-xs font-normal uppercase tracking-wider text-muted-foreground">
        {label}
      </th>
      <td className="py-1.5 text-right text-sm tabular-nums text-muted-foreground">{num(current)}</td>
      <td className="py-1.5 text-right text-sm tabular-nums text-foreground">{num(proposed)}</td>
      <td className="py-1.5 text-right text-xs tabular-nums text-muted-foreground">
        {delta === null ? "—" : `${delta > 0 ? "+" : ""}${Math.round(delta * 10) / 10}`}
      </td>
    </tr>
  );
}

export default function PlanSimulationCard({ simulation, compact = false }) {
  if (!simulation || !simulation.available) {
    return (
      <section aria-labelledby="plan-simulation" className={compact ? "space-y-2" : "space-y-3 rounded-xl border bg-card p-4"}>
        <div className="flex items-center gap-2">
          <GitCompare className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 id="plan-simulation" className="text-sm font-semibold">
            Plan simulation
          </h2>
        </div>
        <p className="text-sm text-muted-foreground">
          {simulation?.reason === "no_upcoming_sessions"
            ? "No planned session sits in the next four weeks, so there is nothing to simulate."
            : "No modelled fitness value is available today, so the simulation cannot start."}
        </p>
      </section>
    );
  }

  const { current, proposed, delta } = simulation;
  return (
    <section aria-labelledby="plan-simulation" className={compact ? "space-y-2" : "space-y-3 rounded-xl border bg-card p-4"}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitCompare className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 id="plan-simulation" className="text-sm font-semibold">
            Plan simulation
          </h2>
        </div>
        <p className="text-xs text-muted-foreground">
          {simulation.days} days · {simulation.planned_sessions} planned session
          {simulation.planned_sessions === 1 ? "" : "s"}
          {simulation.changes_applied > 0 ? ` · ${simulation.changes_applied} proposed change applied` : ""}
        </p>
      </div>

      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="pb-1 pr-2 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Projected
            </th>
            <th scope="col" className="pb-1 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Current
            </th>
            <th scope="col" className="pb-1 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Proposed
            </th>
            <th scope="col" className="pb-1 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          <Row label="Planned load" current={current.total_load} proposed={proposed.total_load} />
          <Row label="Peak fatigue (ATL)" current={current.peak_atl} proposed={proposed.peak_atl} />
          <Row label="End fitness (CTL)" current={current.end_ctl} proposed={proposed.end_ctl} />
          <Row label="Lowest form (TSB)" current={current.min_tsb} proposed={proposed.min_tsb} />
        </tbody>
      </table>

      <p className="text-xs text-muted-foreground">
        {delta && Math.abs(delta.total_load) < 1
          ? "The proposed change leaves the projected load almost unchanged."
          : `The proposed plan projects ${delta && delta.total_load > 0 ? "+" : ""}${num(delta?.total_load)} load against the plan as written, with peak fatigue ${delta && delta.peak_atl > 0 ? "+" : ""}${num(delta?.peak_atl)}.`}
      </p>

      {!compact && Array.isArray(simulation.assumptions) && simulation.assumptions.length > 0 && (
        <ul className="space-y-1 border-t border-border pt-2">
          {simulation.assumptions.map((assumption) => (
            <li key={assumption} className="text-xs text-muted-foreground">
              {assumption}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}