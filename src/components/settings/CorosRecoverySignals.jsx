import React from "react";

// Per-signal outcome of a COROS recovery pull. A provider that does not offer a signal and
// a request that failed are different facts and are never shown as the same thing.
const STATUS_COPY = {
  ok: (signal) => `${signal.dates} day${signal.dates === 1 ? "" : "s"} imported`,
  empty: () => "no records in this period",
  unavailable: () => "not offered by COROS",
  failed: () => "request failed",
};

const STATUS_CLASS = {
  ok: "text-foreground",
  empty: "text-muted-foreground",
  unavailable: "text-muted-foreground",
  failed: "text-destructive",
};

export default function CorosRecoverySignals({ signals }) {
  if (!Array.isArray(signals) || signals.length === 0) return null;
  return (
    <div className="rounded-md border border-border p-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        Recovery signals
      </p>
      <ul className="mt-1.5 space-y-1">
        {signals.map((signal) => {
          const describe = STATUS_COPY[signal.status] || STATUS_COPY.empty;
          return (
            <li key={signal.signal} className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
              <span className="text-muted-foreground">{signal.label}</span>
              <span className={STATUS_CLASS[signal.status] || STATUS_CLASS.empty}>{describe(signal)}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
        Only values COROS actually reports are stored. A missing signal is never filled in
        from another measurement.
      </p>
    </div>
  );
}