import React from "react";
export default function ReadinessScoreCard() {
  return <section aria-label="Readiness score" className="rounded-xl border border-border bg-card p-4 sm:p-6">
    <h2 className="text-lg font-semibold">Readiness score</h2>
    <p className="mt-2 text-3xl font-semibold tabular-nums">72/100</p>
    <p className="text-sm text-muted-foreground">Fixture measurement. Not medical clearance.</p>
  </section>;
}
