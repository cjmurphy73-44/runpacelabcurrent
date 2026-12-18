import React from "react";
import { TrendingUp } from "lucide-react";
import { formatPct } from "@/lib/responsePresentation";

export default function ResponseForecastCard({ forecast }) {
  return (
    <section aria-labelledby="response-forecast" className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2">
        <TrendingUp className="h-4 w-4 text-primary" aria-hidden="true" />
        <h2 id="response-forecast" className="text-sm font-semibold">
          Plausible trajectories
        </h2>
      </div>

      {!forecast.available ? (
        <p className="text-sm text-muted-foreground">
          {forecast.reason === 'no_sport_model'
            ? 'No personal model is fitted yet, so no trajectory is forecast.'
            : 'No trajectory is forecast until a personal model is fitted.'}
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Each line is a scenario, not a promise. The range is an 80% prediction interval for a single future session.
            {forecast.authority !== 'authoritative' ? ' Provisional model: not used to authorise a change.' : ''}
          </p>
          <ul className="space-y-3">
            {forecast.scenarios.map((scenario) => (
              <li key={scenario.label} className="space-y-0.5 border-b border-border/60 pb-2 last:border-b-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm text-foreground">{scenario.label}</span>
                  <span className="text-sm font-semibold tabular-nums">{formatPct(scenario.changePct)}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {scenario.intervalLabel ? `${scenario.intervalLabel} · ` : ''}
                  {scenario.horizonLabel}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}