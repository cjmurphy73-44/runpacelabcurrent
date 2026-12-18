import React from "react";
import { Filter } from "lucide-react";
import { modelStatusLabel } from "@/lib/responsePresentation";

/**
 * The comparability audit: which recorded sessions were allowed into the fit, which
 * were left out and why, and how the sample splits by intensity domain. Exclusions
 * are shown rather than hidden, because a model is only as honest as its sample.
 */
export default function ComparabilityCard({ comparability, domains }) {
  if (!comparability || !comparability.assessed) return null;
  const reasons = comparability.reasons ?? [];
  const split = comparability.domains ?? [];
  const domainModels = Array.isArray(domains) ? domains : [];

  return (
    <section aria-labelledby="comparability" className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="comparability" className="flex items-center gap-2 text-sm font-semibold">
          <Filter className="h-4 w-4 text-primary" aria-hidden="true" />
          What was compared
        </h2>
        <span className="font-mono text-[11px] text-muted-foreground">
          {comparability.comparable}/{comparability.assessed} sessions
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-md border p-2">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Comparable</p>
          <p className="font-mono text-lg font-semibold text-foreground">{comparability.comparable}</p>
        </div>
        <div className="rounded-md border p-2">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Left out</p>
          <p className="font-mono text-lg font-semibold text-foreground">{comparability.excluded}</p>
        </div>
        <div className="rounded-md border p-2">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">HR-load stream</p>
          <p className="font-mono text-lg font-semibold text-foreground">
            {comparability.streamSharePct === null ? "—" : `${comparability.streamSharePct}%`}
          </p>
        </div>
      </div>

      {reasons.length > 0 && (
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Why sessions were left out
          </p>
          <ul className="mt-1 grid gap-1 sm:grid-cols-2">
            {reasons.map((reason) => (
              <li key={reason.key} className="flex items-baseline justify-between gap-2 text-sm">
                <span className="text-muted-foreground">{reason.label}</span>
                <span className="font-mono text-foreground">{reason.count}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {split.length > 0 && (
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Intensity split
          </p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {split.map((entry) => (
              <li key={entry.key} className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground">
                {entry.label} <span className="font-mono text-foreground">{entry.count}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {domainModels.length > 0 && (
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Models by intensity domain
          </p>
          <ul className="mt-1 space-y-1">
            {domainModels.map((entry) => (
              <li key={`${entry.sport}-${entry.domain}`} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span className="text-foreground">{entry.label}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {entry.sessions} sessions · {modelStatusLabel(entry.status)}
                  {entry.slopePctPer10 === null ? "" : ` · ${entry.slopePctPer10 > 0 ? "+" : ""}${entry.slopePctPer10}% / 10`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        {comparability.note}
        {comparability.environmentFlagged > 0
          ? ` ${comparability.environmentFlagged} session${comparability.environmentFlagged === 1 ? "" : "s"} recorded heat, cold or humidity outside the comparison band.`
          : ""}
        {comparability.terrainFlagged > 0
          ? ` ${comparability.terrainFlagged} trail session${comparability.terrainFlagged === 1 ? "" : "s"} carry variable terrain.`
          : ""}
        {comparability.elevationRecorded
          ? ""
          : " Elevation gain is not stored on sessions, so grade is not controlled for."}
      </p>
    </section>
  );
}