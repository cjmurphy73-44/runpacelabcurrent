import React from "react";
import { formatInterval, formatPct } from "@/lib/responsePresentation";

const BADGE = {
  authoritative: "border-success/40 text-success",
  provisional: "border-warning/40 text-warning",
  insufficient: "border-border text-muted-foreground",
};

function Row({ label, value, muted = false }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 py-1.5 last:border-b-0">
      <dt className="text-xs uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className={muted ? "text-sm text-muted-foreground" : "text-sm text-foreground"}>{value}</dd>
    </div>
  );
}

export default function ResponseModelCard({ model }) {
  const validation = model.validation;
  const residualPct =
    model.residualSd === null ? null : Math.round((Math.exp(model.residualSd) - 1) * 100);
  return (
    <article className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{model.label}</h3>
        <span className={`rounded border px-1.5 py-px text-[10px] uppercase tracking-wider ${BADGE[model.status] ?? BADGE.insufficient}`}>
          {model.statusLabel}
        </span>
      </div>

      <p className="text-xs text-muted-foreground">
        {model.sessions} comparable session{model.sessions === 1 ? "" : "s"} over {model.spanDays} days · fitness range{" "}
        {model.ctlRange} points
        {model.streamSharePct !== null ? ` · ${model.streamSharePct}% HR-load stream coverage` : ""}
      </p>

      {model.slopePctPer10 === null ? (
        <p className="text-sm text-muted-foreground">
          No personal slope is estimated yet, so no load-to-performance relationship is claimed.
        </p>
      ) : (
        <dl className="text-sm">
          <Row
            label="Per 10 fitness points"
            value={`${formatPct(model.slopePctPer10)} speed or power per heartbeat`}
          />
          <Row label="90% interval" value={formatInterval(model.slopeInterval) || "not available"} muted />
          {model.fatigueTerm && (
            <Row label="Per 10 form points" value={formatPct(model.fatiguePctPer10)} />
          )}
          {model.fatigueTerm && (
            <Row label="Fatigue interval" value={formatInterval(model.fatigueInterval) || "not available"} muted />
          )}
          {model.r2 !== null && <Row label="Variance explained" value={`${Math.round(model.r2 * 100)}%`} muted />}
          {residualPct !== null && (
            <Row label="Session-to-session error" value={`±${Math.max(0, residualPct)}%`} muted />
          )}
        </dl>
      )}

      {validation && validation.improvementPct !== null ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Out of sample, across {validation.folds} held-out sessions, it predicts{" "}
          <span className={validation.beatsBaseline ? "text-success" : "text-warning"}>
            {formatPct(validation.improvementPct)}
          </span>{" "}
          better than {validation.baselineLabel}.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Out-of-sample validation is not available yet.</p>
      )}

      {model.gateReasons.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {model.gateReasons.map((reason) => (
            <span key={reason} className="rounded border border-border px-1.5 py-px text-[10px] uppercase tracking-wider text-muted-foreground">
              needs {reason}
            </span>
          ))}
        </div>
      )}
    </article>
  );
}