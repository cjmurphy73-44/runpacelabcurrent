import React from "react";
import { Compass } from "lucide-react";
import { INTELLIGENCE_STATE_CLASS } from "@/lib/responsePresentation";

/**
 * The combined reading: one state, what changed and why. It references the stored
 * weekly and twelve-week views rather than restating them, so the athlete is never
 * shown two competing explanations of the same period.
 */
export default function TrainingIntelligenceCard({ intelligence }) {
  if (!intelligence?.available) return null;
  const tone = INTELLIGENCE_STATE_CLASS[intelligence.state] ?? INTELLIGENCE_STATE_CLASS.uncertain;
  const changes = Array.isArray(intelligence.whatChanged) ? intelligence.whatChanged : [];
  const gaps = Array.isArray(intelligence.gaps) ? intelligence.gaps : [];

  return (
    <section aria-labelledby="training-intelligence" className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="training-intelligence" className="flex items-center gap-2 text-sm font-semibold">
          <Compass className="h-4 w-4 text-primary" aria-hidden="true" />
          Training intelligence
        </h2>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${tone}`}>
          {intelligence.label}
        </span>
      </div>

      <div>
        <p className="text-sm font-medium text-foreground">{intelligence.headline}</p>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{intelligence.why}</p>
      </div>

      {changes.length > 0 && (
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            What changed and why
          </p>
          <ul className="mt-1.5 space-y-1.5">
            {changes.map((item, index) => (
              <li key={`${item.basis}-${index}`} className="flex flex-wrap items-baseline gap-1.5 text-sm">
                <span className="text-foreground">{item.text}</span>
                <span className="rounded border border-border px-1 py-px font-mono text-[10px] text-muted-foreground">
                  {item.basis}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        {intelligence.weeksConnected} stored week{intelligence.weeksConnected === 1 ? "" : "s"} connected ·{" "}
        {intelligence.confidence} confidence
        {intelligence.latestWeek?.week_start ? ` · latest week ${intelligence.latestWeek.week_start}` : ""}
      </p>

      {gaps.length > 0 && (
        <ul className="space-y-1 border-t border-border pt-2">
          {gaps.map((gap) => (
            <li key={gap} className="text-xs text-muted-foreground">
              {gap}
            </li>
          ))}
        </ul>
      )}

      {intelligence.note && <p className="text-[11px] leading-relaxed text-muted-foreground">{intelligence.note}</p>}
    </section>
  );
}