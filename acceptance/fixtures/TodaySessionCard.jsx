import React from "react";
export default function TodaySessionCard() {
  return <section aria-label="Today's session" className="rounded-xl border border-border bg-card p-4 sm:p-6">
    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Today's session</p>
    <h2 className="mt-1 text-xl font-semibold">Easy aerobic run</h2>
    <p className="mt-2 text-sm text-muted-foreground">Fixture-only prescribed session · 40 minutes · conversational effort.</p>
    <button type="button" className="mt-4 min-h-11 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground">View session details</button>
  </section>;
}
