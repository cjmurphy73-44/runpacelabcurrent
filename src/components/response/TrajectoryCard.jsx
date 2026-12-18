import React from "react";
import { Gauge, Compass } from "lucide-react";
import { formatPct } from "@/lib/responsePresentation";

const DIRECTION = {
  improving: "Improving",
  likely_improving: "Likely improving",
  flat: "Flat",
  declining: "Declining",
  unknown: "Not yet readable",
};

const READINESS_TONE = {
  ready: "text-success",
  building: "text-primary",
  underprepared: "text-warning",
  overreached: "text-danger",
  unknown: "text-muted-foreground",
};

const READINESS_LABEL = {
  ready: "Ready",
  building: "Building",
  underprepared: "Underprepared",
  overreached: "Overreached",
  unknown: "Unknown",
};

/**
 * Where performance is heading and how ready the training state is. The direction
 * carries the model's interval, and readiness names every component so the score
 * can be argued with rather than taken on trust.
 */
export default function TrajectoryCard({ trajectory }) {
  if (!trajectory) return null;
  const readiness = trajectory.readiness ?? { available: false, components: [] };
  const tone = READINESS_TONE[readiness.status] ?? READINESS_TONE.unknown;

  return (
    <section aria-labelledby="trajectory" className="space-y-3 rounded-xl border bg-card p-4">
      <h2 id="trajectory" className="flex items-center gap-2 text-sm font-semibold">
        <Compass className="h-4 w-4 text-primary" aria-hidden="true" />
        Trajectory and race readiness
      </h2>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1 rounded-lg border p-3">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Performance direction</p>
          <p className="text-sm font-medium text-foreground">{DIRECTION[trajectory.direction] ?? "Not yet readable"}</p>
          {trajectory.available ? (
            <p className="font-mono text-[11px] text-muted-foreground">
              {formatPct(trajectory.expectedChangePct)} over {trajectory.horizonLabel || "the modelled horizon"}
              {trajectory.intervalLabel ? ` (80% ${trajectory.intervalLabel})` : ""}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              No personal model is fitted, so no direction is stated.
            </p>
          )}
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
            {trajectory.authority} authority
          </p>
        </div>

        <div className="space-y-1 rounded-lg border p-3">
          <div className="flex items-baseline justify-between">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Race readiness</p>
            <span className={`text-[11px] font-semibold ${tone}`}>
              {READINESS_LABEL[readiness.status] ?? READINESS_LABEL.unknown}
            </span>
          </div>
          <p className="flex items-center gap-1.5 font-mono text-2xl font-semibold text-foreground">
            <Gauge className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            {readiness.available ? readiness.score : "—"}
            {readiness.available && <span className="text-xs text-muted-foreground">/ 100</span>}
          </p>
          {readiness.available ? (
            <ul className="space-y-1">
              {readiness.components.map((component) => (
                <li key={component.key} className="space-y-0.5">
                  <div className="flex items-baseline justify-between text-[11px]">
                    <span className="text-muted-foreground">{component.label}</span>
                    <span className="font-mono text-foreground">{component.score}</span>
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-secondary">
                    <span
                      className="block h-full bg-primary"
                      style={{ width: `${Math.max(0, Math.min(100, Number(component.score) || 0))}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              Fitness, form or recovery is not recorded today, so readiness cannot be scored.
            </p>
          )}
        </div>
      </div>

      {readiness.note && <p className="text-[11px] leading-relaxed text-muted-foreground">{readiness.note}</p>}

      {trajectory.gaps?.length > 0 && (
        <ul className="space-y-1 border-t border-border pt-2">
          {trajectory.gaps.map((gap) => (
            <li key={gap} className="text-[11px] text-muted-foreground">
              {gap}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}