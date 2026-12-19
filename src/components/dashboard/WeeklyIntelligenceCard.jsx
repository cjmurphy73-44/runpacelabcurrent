import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  CalendarRange, Sparkles, RefreshCw, Lock, AlertTriangle, CheckCircle2, Loader2, Info,
} from "lucide-react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  presentWeeklySynthesis, selectWeekRecord, timeAgoLabel,
  todayLocalISO, weekRangeLabel, weekStartOf, weekWindow,
} from "@/lib/weeklySynthesis";

function SectionCell({ label, text, value, unit }) {
  return (
    <div className="rounded-md bg-secondary/40 p-3">
      <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</dt>
      {value && (
        <dd className="mt-1 flex items-baseline gap-1.5">
          <span className="font-heading text-xl font-semibold tabular-nums text-foreground">{value}</span>
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{unit}</span>
        </dd>
      )}
      <dd className={`text-sm leading-relaxed text-muted-foreground ${value ? "mt-1" : "mt-1.5"}`}>{text}</dd>
    </div>
  );
}

function EvidenceItem({ text, basisLabel }) {
  return (
    <li className="text-sm leading-relaxed">
      <span className="text-foreground">{text}</span>
      {basisLabel && (
        <span className="ml-1.5 inline-block whitespace-nowrap rounded border border-border px-1 py-px align-middle text-[10px] uppercase tracking-wider text-muted-foreground">
          {basisLabel}
        </span>
      )}
    </li>
  );
}

export default function WeeklyIntelligenceCard({ athleteId }) {
  const today = todayLocalISO();
  const weekStart = weekStartOf(today);
  const weekRange = weekWindow(weekStart);

  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState(null);
  const [gated, setGated] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);

  const load = useCallback(async () => {
    if (!athleteId) return;
    setLoading(true);
    try {
      const response = await base44.entities.WeeklySynthesis.filter(
        { athlete_id: athleteId, week_start: weekStart },
        { sort: "-created_date", limit: 5 },
      );
      const rows = Array.isArray(response) ? response : response?.items ?? [];
      setRecord(selectWeekRecord(rows, athleteId, weekStart));
    } catch {
      setError("Couldn't load this week's summary.");
    } finally {
      setLoading(false);
    }
  }, [athleteId, weekStart]);

  useEffect(() => {
    load();
  }, [load]);

  const build = async (refresh = false) => {
    if (!athleteId) return;
    setBuilding(true);
    setError(null);
    setRateLimited(false);
    try {
      const response = await base44.functions.invoke("weeklySynthesis", {
        athlete_id: athleteId,
        today,
        ...(refresh ? { refresh: true } : {}),
      });
      const data = response?.data ?? {};
      if (data.gated) {
        setGated(true);
        return;
      }
      if (data.rateLimited) {
        setRateLimited(true);
        return;
      }
      if (data.error) {
        setError(data.error);
        return;
      }
      if (data.synthesis) setRecord(data.synthesis);
    } catch (err) {
      setError(err?.message || "Couldn't build this week's summary.");
    } finally {
      setBuilding(false);
    }
  };

  if (!athleteId) return null;

  const view = presentWeeklySynthesis(record);
  const rangeLabel = weekRangeLabel(weekRange.start, weekRange.end);
  const partialLoad =
    typeof view.sample?.verified_load_share_pct === "number" &&
    view.sample.verified_load_share_pct > 0 &&
    view.sample.verified_load_share_pct < 100;

  return (
    <Card className="border-border shadow-sm">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarRange className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <CardTitle className="text-sm font-heading">This week</CardTitle>
            {view.partial && (
              <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                In progress
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{rangeLabel}</p>
        </div>
        {view.state === "complete" && (
          <Button
            variant="ghost"
            size="icon"
            className="min-h-11 min-w-11 shrink-0"
            onClick={() => build(true)}
            disabled={building}
            aria-label="Refresh this week's summary"
            title="Rebuild this week's summary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${building ? "animate-spin" : ""}`} aria-hidden="true" />
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-4">
        {loading ? (
          <div className="space-y-2" role="status">
            <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
            <div className="h-3 w-5/6 animate-pulse rounded bg-muted" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
          </div>
        ) : gated ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>Weekly intelligence is part of Pro.</span>
            </div>
            <Button asChild size="sm" variant="outline" className="min-h-11">
              <Link to="/subscribe">See plans</Link>
            </Button>
          </div>
        ) : rateLimited ? (
          <p className="text-sm text-muted-foreground">
            You've reached today's weekly synthesis limit. You can rebuild it again tomorrow.
          </p>
        ) : view.state === "missing" ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              One summary of the week: what you completed against the plan, how load is moving, whether
              recovery is keeping pace, and what to consider next week. Every point names the data behind it.
            </p>
            {weekRange.end > today && (
              <p className="text-xs text-muted-foreground">
                The week is still running. Building now covers the days recorded so far.
              </p>
            )}
            <Button size="sm" onClick={() => build(false)} disabled={building} className="min-h-11">
              {building ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Building summary</>
              ) : (
                <><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Build this week's summary</>
              )}
            </Button>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        ) : view.state === "insufficient" ? (
          <div className="space-y-3">
            <p className="text-lg font-heading font-semibold leading-snug">
              {view.headline || "Nothing is recorded for this week yet."}
            </p>
            {view.narrative && <p className="text-sm text-muted-foreground">{view.narrative}</p>}
            <Button asChild size="sm" variant="outline" className="min-h-11">
              <Link to="/import">Import a workout</Link>
            </Button>
          </div>
        ) : view.state === "pending" ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              This week's summary is not finished yet.
            </p>
            <Button size="sm" onClick={() => build(true)} disabled={building} className="min-h-11">
              {building ? (
                <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Building summary</>
              ) : (
                <><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Build this week's summary</>
              )}
            </Button>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        ) : (
          <>
            <div className="space-y-1.5">
              <p className="text-lg font-heading font-semibold leading-snug text-foreground sm:text-xl">
                {view.headline}
              </p>
              {view.narrative && <p className="text-sm leading-relaxed text-muted-foreground">{view.narrative}</p>}
            </div>

            {view.sections.length > 0 && (
              <dl className="grid gap-2 sm:grid-cols-3">
                {view.sections.map((section) => (
                  <SectionCell
                    key={section.key}
                    label={section.label}
                    text={section.text}
                    value={section.value}
                    unit={section.unit}
                  />
                ))}
              </dl>
            )}

            {(view.improving.length > 0 || view.attention.length > 0) && (
              <div className="grid gap-3 sm:grid-cols-2">
                {view.improving.length > 0 && (
                  <div>
                    <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <CheckCircle2 className="h-3 w-3 text-success" aria-hidden="true" /> Holding up
                    </p>
                    <ul className="space-y-1.5">
                      {view.improving.map((item, index) => (
                        <EvidenceItem key={`up-${index}`} text={item.text} basisLabel={item.basisLabel} />
                      ))}
                    </ul>
                  </div>
                )}
                {view.attention.length > 0 && (
                  <div>
                    <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <AlertTriangle className="h-3 w-3 text-warning" aria-hidden="true" /> Worth watching
                    </p>
                    <ul className="space-y-1.5">
                      {view.attention.map((item, index) => (
                        <EvidenceItem key={`watch-${index}`} text={item.text} basisLabel={item.basisLabel} />
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {view.nextWeek.length > 0 && (
              <div>
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Next week
                </p>
                <ul className="space-y-2">
                  {view.nextWeek.map((step, index) => (
                    <li key={`next-${index}`} className="flex gap-2 text-sm leading-relaxed">
                      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-border text-[10px] text-muted-foreground">
                        {index + 1}
                      </span>
                      <span className="min-w-0">
                        <span className="text-foreground">{step.action}</span>
                        <span
                          className={`ml-1.5 inline-block whitespace-nowrap rounded border px-1 py-px align-middle text-[10px] uppercase tracking-wider ${
                            step.kind === "observation"
                              ? "border-success/40 text-success"
                              : "border-warning/40 text-warning"
                          }`}
                        >
                          {step.kind === "observation" ? "From your data" : "Inference"}
                        </span>
                        <span className="ml-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                          {step.basisLabel}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {view.topSessions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Biggest load
                </span>
                {view.topSessions.map((session, index) => (
                  <span
                    key={`${session.session_id || session.date}-${index}`}
                    className="rounded border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground"
                  >
                    {session.date?.slice(5)} {session.sport}
                    {typeof session.share_pct === "number" ? `, ${session.share_pct}%` : ""}
                    {session.measured ? "" : ", est."}
                  </span>
                ))}
              </div>
            )}

            {view.gaps.length > 0 && (
              <div className="rounded-md border border-border bg-muted/30 p-3">
                <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Info className="h-3 w-3" aria-hidden="true" /> What this week does not tell us
                </p>
                <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-muted-foreground">
                  {view.gaps.map((gap, index) => (
                    <li key={`gap-${index}`}>{gap}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
              <span>
                {partialLoad ? `Load ${view.sample.verified_load_share_pct}% measured · ` : ""}
                {view.source === "llm_screened"
                  ? "Written from your recorded data, evidence screened"
                  : "Built from your recorded data"}
                {view.generatedAt ? ` · ${timeAgoLabel(view.generatedAt)}` : ""}
              </span>
              {error && <span className="text-destructive">{error}</span>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}