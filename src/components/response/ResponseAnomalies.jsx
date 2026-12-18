import React from "react";
import { AlertTriangle, Info } from "lucide-react";
import { formatPct } from "@/lib/responsePresentation";

export default function ResponseAnomalies({ anomalies }) {
  return (
    <section aria-labelledby="response-anomalies" className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-warning" aria-hidden="true" />
        <h2 id="response-anomalies" className="text-sm font-semibold">
          Response anomalies
        </h2>
      </div>

      {!anomalies.available ? (
        <p className="text-sm text-muted-foreground">
          {anomalies.reason === 'no_personal_model'
            ? 'Anomalies need a fitted personal model to compare against.'
            : 'Too few sessions with residuals to judge whether a session differs from your pattern.'}
        </p>
      ) : anomalies.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No session in the last {anomalies.recent_sessions || 10} sits two standard deviations from your established pattern.
        </p>
      ) : (
        <ul className="space-y-2">
          {anomalies.items.map((item) => (
            <li key={`${item.kind}-${item.date}-${item.direction}`} className="flex items-start gap-2 text-sm">
              <span
                className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${item.direction === 'above' ? 'bg-success' : 'bg-warning'}`}
                aria-hidden="true"
              />
              <span className="text-foreground">
                {item.text}
                {item.changePct !== null && (
                  <span className="ml-1 text-xs text-muted-foreground">({formatPct(item.changePct)})</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {anomalies.note && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {anomalies.note}
        </p>
      )}
    </section>
  );
}