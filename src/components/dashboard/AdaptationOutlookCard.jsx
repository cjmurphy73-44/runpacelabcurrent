import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity, AlertTriangle, ArrowRight, CheckCircle2, Info, Loader2, Lock, RefreshCw, TrendingUp,
} from "lucide-react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { presentAdaptation, presentEvidenceCoverage, signalValueLabel } from "@/lib/adaptationPresentation";
import { timeAgoLabel, todayLocalISO } from "@/lib/weeklySynthesis";

const TONE_TEXT = {
  success: "text-success",
  warning: "text-warning",
  primary: "text-primary",
  muted: "text-muted-foreground",
};

const TONE_BORDER = {
  success: "border-l-success",
  warning: "border-l-warning",
  primary: "border-l-primary",
  muted: "border-l-border",
};

const PROVENANCE_CHIP = {
  measured: "border-success/40 text-success",
  calculated: "border-border text-muted-foreground",
  inference: "border-warning/40 text-warning",
};

function ProvenanceChip({ provenance, label }) {
  return (
    <span
      className={`inline-block whitespace-nowrap rounded border px-1 py-px text-[10px] uppercase tracking-wider align-middle ${
        PROVENANCE_CHIP[provenance] || PROVENANCE_CHIP.calculated
      }`}
    >
      {label}
    </span>
  );
}

function SignalTile({ signal }) {
  return (
    <div className="rounded-md bg-secondary/40 p-3">
      <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{signal.label}</dt>
      <dd className="mt-1 flex items-baseline gap-1.5">
        <span className="font-heading text-xl font-semibold tabular-nums text-foreground">
          {signalValueLabel(signal)}
        </span>
        {signal.unit && (
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{signal.unit}</span>
        )}
      </dd>
      <dd className="mt-1 flex items-center gap-1.5">
        <ProvenanceChip provenance={signal.provenance} label={signal.provenanceLabel} />
      </dd>
      <dd className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{signal.text}</dd>
    </div>
  );
}

function EvidenceList({ title, icon: Icon, iconClass, items }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        <Icon className={`h-3 w-3 ${iconClass}`} aria-hidden="true" /> {title}
      </p>
      <ul className="space-y-1.5">
        {items.map((item, index) => (
          <li key={`${title}-${index}`} className="text-sm leading-relaxed">
            <span className="text-foreground">{item.text}</span>
            <span className="ml-1.5 inline-block align-middle">
              <ProvenanceChip provenance={item.provenance} label={item.provenanceLabel} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function AdaptationOutlookCard({ athleteId }) {
  const today = todayLocalISO();
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [building, setBuilding] = useState(false);
  const [gated, setGated] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!athleteId) return;
    setLoading(true);
    try {
      const response = await base44.entities.AthleteAdaptation.filter(
        { athlete_id: athleteId },
        { sort: "-generated_at", limit: 3 },
      );
      const rows = Array.isArray(response) ? response : response?.items ?? [];
      setRecord(rows[0] ?? null);
    } catch {
      setError("Couldn't load your training response.");
    } finally {
      setLoading(false);
    }
  }, [athleteId]);

  useEffect(() => {
    load();
  }, [load]);

  const build = async (refresh = false) => {
    if (!athleteId) return;
    setBuilding(true);
    setError(null);
    try {
      const response = await base44.functions.invoke("athleteAdaptation", {
        athlete_id: athleteId,
        today,
        ...(refresh ? { refresh: true } : {}),
      });
      const data = response?.data ?? {};
      if (data.gated) {
        setGated(true);
        return;
      }
      if (data.error) {
        setError(data.error);
        return;
      }
      if (data.adaptation) setRecord(data.adaptation);
    } catch (err) {
      setError(err?.message || "Couldn't build your training response.");
    } finally {
      setBuilding(false);
    }
  };

  if (!athleteId) return null;

  const view = presentAdaptation(record);
  const stale = Boolean(record?.as_of) && record.as_of !== today;
  const coverage = presentEvidenceCoverage(record?.evidence_coverage);

  return (
    <Card className="border-border shadow-sm">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <TrendingUp className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <CardTitle className="text-sm font-heading">Training response</CardTitle>
            {view.state !== "missing" && (
              <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                {view.confidence} confidence
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Twelve weeks of recorded training, read as a direction rather than a score.
          </p>
        </div>
        {view.state !== "missing" && (
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            onClick={() => build(true)}
            disabled={building}
            title="Rebuild this assessment"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${building ? "animate-spin" : ""}`} aria-hidden="true" />
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-4">
        {loading ? (
          <div className="space-y-2" role="status">
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-5/6 animate-pulse rounded bg-muted" />
            <div className="h-3 w-3/4 animate-pulse rounded bg-muted" />
          </div>
        ) : gated ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>Training response is part of Pro.</span>
            </div>
            <Button asChild size="sm" variant="outline" className="min-h-11">
              <Link to="/subscribe">See plans</Link>
            </Button>
          </div>
        ) : view.state === "missing" ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Connect the last twelve weeks of training into one reading: whether consistency is improving, whether
              load is being absorbed, whether performance is responding, and whether recovery is keeping pace.
            </p>
            <Button size="sm" onClick={() => build(false)} disabled={building} className="min-h-11">
              {building ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Reading your training
                </>
              ) : (
                <>
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" /> Build my training response
                </>
              )}
            </Button>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
        ) : (
          <>
            <div className={`rounded-md border-l-2 bg-secondary/30 p-3 ${TONE_BORDER[view.tone]}`}>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className={`font-heading text-lg font-semibold ${TONE_TEXT[view.tone]}`}>{view.stateLabel}</span>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{view.blurb}</span>
              </div>
              <p className="mt-1.5 text-sm font-medium leading-snug text-foreground">{view.headline}</p>
              {view.summary && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{view.summary}</p>}
            </div>

            {coverage.length > 0 && (
              <section aria-labelledby="adaptation-evidence-coverage" className="space-y-2">
                <div>
                  <h3 id="adaptation-evidence-coverage" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Evidence coverage</h3>
                  <p className="mt-1 text-xs text-muted-foreground">These are separate evidence checks, not a combined score. Limited data narrows what this assessment can conclude.</p>
                </div>
                <dl className="grid gap-2 sm:grid-cols-2">
                  {coverage.map((item) => (
                    <div key={item.key} className="rounded-md border border-border p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <dt className="text-sm font-medium text-foreground">{item.label}</dt>
                        <dd className={`text-[10px] font-semibold uppercase tracking-wider ${item.tone === "success" ? "text-success" : item.tone === "warning" ? "text-warning" : "text-muted-foreground"}`}>{item.status}</dd>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.detail}</p>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {view.signals.length > 0 && (
              <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {view.signals.map((signal) => (
                  <SignalTile key={signal.key} signal={signal} />
                ))}
              </dl>
            )}

            {(view.working.length > 0 || view.notWorking.length > 0) && (
              <div className="grid gap-3 sm:grid-cols-2">
                <EvidenceList
                  title="What is working"
                  icon={CheckCircle2}
                  iconClass="text-success"
                  items={view.working}
                />
                <EvidenceList
                  title="What is not working"
                  icon={AlertTriangle}
                  iconClass="text-warning"
                  items={view.notWorking}
                />
              </div>
            )}

            {view.proposal && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Plan adjustment
                  </p>
                  <p className="text-sm font-medium text-foreground">{view.proposal.headline}</p>
                  <p className="text-xs text-muted-foreground">{view.proposal.decisionLabel}</p>
                </div>
                <Button asChild size="sm" variant="outline" className="min-h-9 shrink-0">
                  <Link to="/plan">
                    {view.proposal.warranted ? "Review in your plan" : "See your plan"}
                    <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            )}

            {view.whatWouldChangeIt.length > 0 && (
              <div className="rounded-md border border-border bg-muted/30 p-3">
                <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Info className="h-3 w-3" aria-hidden="true" /> What would change this reading
                </p>
                <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-muted-foreground">
                  {view.whatWouldChangeIt.map((item, index) => (
                    <li key={`change-${index}`}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            {view.gaps.length > 0 && (
              <div className="rounded-md border border-border bg-muted/30 p-3">
                <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Info className="h-3 w-3" aria-hidden="true" /> What this assessment cannot see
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
                {view.weeklyHistory.length > 0
                  ? `Connected to ${view.weeklyHistory.length} weekly summar${view.weeklyHistory.length === 1 ? "y" : "ies"} · `
                  : ""}
                Calculated from your recorded training
                {view.generatedAt ? ` · ${timeAgoLabel(view.generatedAt)}` : ""}
                {stale ? " · rebuild to include today" : ""}
              </span>
              {error && <span className="text-destructive">{error}</span>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}