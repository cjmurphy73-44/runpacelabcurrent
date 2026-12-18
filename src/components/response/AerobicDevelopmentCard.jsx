import React from "react";
import { TrendingDown, TrendingUp, Minus, Activity } from "lucide-react";
import { formatPct } from "@/lib/responsePresentation";

const TREND = {
  improving: { label: "Improving", Icon: TrendingUp, tone: "text-success" },
  declining: { label: "Declining", Icon: TrendingDown, tone: "text-danger" },
  stable: { label: "Stable", Icon: Minus, tone: "text-muted-foreground" },
  insufficient: { label: "Not enough evidence", Icon: Minus, tone: "text-muted-foreground" },
};

function Distribution({ distribution }) {
  if (!distribution) return null;
  const rows = [
    { label: "Easy", value: distribution.easy_pct, className: "bg-zone-1" },
    { label: "Moderate", value: distribution.moderate_pct, className: "bg-zone-3" },
    { label: "Hard", value: distribution.hard_pct, className: "bg-zone-5" },
  ];
  return (
    <div className="space-y-1">
      <div className="flex h-1.5 overflow-hidden rounded-full bg-secondary">
        {rows.map((row) => (
          <span
            key={row.label}
            className={row.className}
            style={{ width: `${Math.max(0, Math.min(100, Number(row.value) || 0))}%` }}
          />
        ))}
      </div>
      <p className="font-mono text-[10px] text-muted-foreground">
        {rows.map((row) => `${row.label} ${row.value ?? 0}%`).join(" · ")}
      </p>
    </div>
  );
}

/**
 * Aerobic development per sport: whether speed or power per heartbeat is moving
 * across comparable steady sessions, with decoupling and the recorded intensity mix
 * beside it so a change can be read in context.
 */
export default function AerobicDevelopmentCard({ development }) {
  if (!development || !development.sports?.length) return null;

  return (
    <section aria-labelledby="aerobic-development" className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="aerobic-development" className="flex items-center gap-2 text-sm font-semibold">
          <Activity className="h-4 w-4 text-primary" aria-hidden="true" />
          Aerobic development
        </h2>
        <span className="font-mono text-[11px] text-muted-foreground">
          {development.comparableSessions} comparable sessions
        </span>
      </div>

      <ul className="space-y-3">
        {development.sports.map((sport) => {
          const trend = TREND[sport.trend] ?? TREND.insufficient;
          const Icon = trend.Icon;
          return (
            <li key={sport.sport} className="space-y-1.5 rounded-lg border p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-foreground">{sport.label}</span>
                <span className={`flex items-center gap-1 text-[11px] ${trend.tone}`}>
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {trend.label}
                </span>
              </div>

              {sport.available ? (
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
                  <span>
                    change <span className="text-foreground">{formatPct(sport.changePct)}</span>
                  </span>
                  <span>
                    per 30 days <span className="text-foreground">{formatPct(sport.slopePctPer30d)}</span>
                  </span>
                  <span>
                    decoupling{" "}
                    <span className="text-foreground">
                      {sport.decouplingAvgPct === null ? "not recorded" : `${sport.decouplingAvgPct}%`}
                    </span>
                  </span>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {sport.sessions} comparable aerobic session{sport.sessions === 1 ? "" : "s"} across{" "}
                  {sport.spanDays} days. A trend needs at least six sessions across four weeks.
                </p>
              )}

              <Distribution distribution={sport.distribution} />
            </li>
          );
        })}
      </ul>

      {development.gaps?.length > 0 && (
        <ul className="space-y-1 border-t border-border pt-2">
          {development.gaps.slice(0, 3).map((gap) => (
            <li key={gap} className="text-[11px] text-muted-foreground">
              {gap}
            </li>
          ))}
        </ul>
      )}

      <p className="text-[11px] leading-relaxed text-muted-foreground">{development.note}</p>
    </section>
  );
}