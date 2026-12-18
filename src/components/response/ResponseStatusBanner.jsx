import React from "react";
import { Activity, AlertTriangle } from "lucide-react";

const TONE = {
  success: "border-l-success",
  warning: "border-l-warning",
  muted: "border-l-border",
  primary: "border-l-primary",
};

const TONE_TEXT = {
  success: "text-success",
  warning: "text-warning",
  muted: "text-muted-foreground",
  primary: "text-primary",
};

export default function ResponseStatusBanner({ view }) {
  const form = view.currentForm;
  return (
    <section
      aria-labelledby="response-verdict"
      className={`rounded-xl border border-l-2 bg-card p-4 ${TONE[view.tone] ?? TONE.muted}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="response-verdict" className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider">
          <Activity className={`h-4 w-4 ${TONE_TEXT[view.tone] ?? TONE_TEXT.muted}`} aria-hidden="true" />
          {view.statusLabel}
        </h2>
        {form && (
          <p className="text-xs text-muted-foreground">
            Fitness {form.ctl ?? "not calculated"} · fatigue {form.atl ?? "not calculated"} · form {form.tsb ?? "not calculated"}
            {form.date ? ` on ${form.date}` : ""}
          </p>
        )}
      </div>
      <p className="mt-2 text-base font-medium leading-snug text-foreground">{view.headline}</p>
      {view.blurb && <p className="mt-1 text-sm text-muted-foreground">{view.blurb}</p>}
      {view.summary && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{view.summary}</p>}
      {view.status === "provisional" && (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-warning">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Shown with its uncertainty. It does not authorise a training change.
        </p>
      )}
    </section>
  );
}