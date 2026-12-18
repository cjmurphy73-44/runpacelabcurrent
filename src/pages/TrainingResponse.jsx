import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { useAthlete } from "@/hooks/useAthlete";
import { presentResponse } from "@/lib/responsePresentation";
import PageShell from "@/components/layout/PageShell";
import { Button } from "@/components/ui/button";
import ResponseStatusBanner from "@/components/response/ResponseStatusBanner";
import ResponseModelCard from "@/components/response/ResponseModelCard";
import ResponseForecastCard from "@/components/response/ResponseForecastCard";
import ResponseAnomalies from "@/components/response/ResponseAnomalies";
import PlanSimulationCard from "@/components/response/PlanSimulationCard";
import TrainingIntelligenceCard from "@/components/response/TrainingIntelligenceCard";
import ComparabilityCard from "@/components/response/ComparabilityCard";
import AerobicDevelopmentCard from "@/components/response/AerobicDevelopmentCard";
import TrajectoryCard from "@/components/response/TrajectoryCard";
import { Activity, Info, RefreshCw } from "lucide-react";

export default function TrainingResponse() {
  const { athlete, loading: athleteLoading, error: athleteError } = useAthlete();
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [gated, setGated] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const athleteId = athlete?.id ?? null;

  const load = useCallback(
    async (refresh = false) => {
      if (!athleteId) {
        setLoading(false);
        return;
      }
      if (refresh) setBusy(true);
      else setLoading(true);
      setError("");
      try {
        if (!refresh) {
          const response = await base44.entities.IndividualResponse.filter(
            { athlete_id: athleteId },
            { sort: "-generated_at", limit: 3 },
          );
          const rows = Array.isArray(response) ? response : response?.items ?? [];
          if (rows.length) {
            setRecord(rows[0]);
            return;
          }
        }
        const built = await base44.functions.invoke("individualResponse", {
          athlete_id: athleteId,
          ...(refresh ? { refresh: true } : {}),
        });
        if (built?.data?.gated) {
          setGated(true);
          return;
        }
        setRecord(built?.data?.response ?? null);
      } catch (e) {
        setError(e?.response?.data?.error || e?.message || "Couldn't load your training response.");
      } finally {
        setLoading(false);
        setBusy(false);
      }
    },
    [athleteId],
  );

  useEffect(() => {
    load(false);
  }, [load]);

  const view = presentResponse(record);

  return (
    <PageShell
      title="Training response"
      icon={Activity}
      description="How your own recorded sessions connect training load to performance, with the uncertainty stated and an out-of-sample check before the model is allowed to speak with authority."
      actions={
        athleteId && !gated ? (
          <Button type="button" size="sm" variant="outline" onClick={() => load(true)} disabled={busy || loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
            {busy ? "Rebuilding" : "Rebuild"}
          </Button>
        ) : null
      }
    >
      {athleteLoading || loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Fitting your response from recorded sessions…
        </p>
      ) : athleteError || !athleteId ? (
        <p className="text-sm text-muted-foreground">
          Link an athlete profile first, then this page fits a response from your recorded sessions.
        </p>
      ) : gated ? (
        <p className="text-sm text-muted-foreground">
          Individual training response is part of Pro.{" "}
          <Link to="/subscribe" className="text-primary underline underline-offset-2">
            See plans
          </Link>
          .
        </p>
      ) : error ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => load(false)}>
            Try again
          </Button>
        </div>
      ) : !record ? (
        <p className="text-sm text-muted-foreground">
          No response assessment is stored yet. Record a few sessions with heart rate and distance or power, then rebuild.
        </p>
      ) : (
        <>
          <ResponseStatusBanner view={view} />

          <TrainingIntelligenceCard intelligence={view.intelligence} />

          {(view.comparability || view.development?.sports?.length > 0) && (
            <div className="grid gap-4 md:grid-cols-2">
              <ComparabilityCard comparability={view.comparability} domains={view.domains} />
              <AerobicDevelopmentCard development={view.development} />
            </div>
          )}

          {view.models.length > 0 && (
            <section aria-labelledby="response-models" className="space-y-3">
              <h2 id="response-models" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Your model, by sport
              </h2>
              <div className="grid gap-3 md:grid-cols-2">
                {view.models.map((model) => (
                  <ResponseModelCard key={model.sport} model={model} />
                ))}
              </div>
            </section>
          )}

          <TrajectoryCard trajectory={view.trajectory} />

          <div className="grid gap-4 md:grid-cols-2">
            <ResponseForecastCard forecast={view.forecast} />
            <ResponseAnomalies anomalies={view.anomalies} />
          </div>

          <PlanSimulationCard simulation={view.simulation} />

          {(view.gaps.length > 0 || view.limitations.length > 0) && (
            <section aria-labelledby="response-evidence" className="space-y-2 rounded-xl border bg-card p-4">
              <h2 id="response-evidence" className="flex items-center gap-2 text-sm font-semibold">
                <Info className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                What this cannot tell you
              </h2>
              {view.gaps.length > 0 && (
                <ul className="space-y-1">
                  {view.gaps.map((gap) => (
                    <li key={gap} className="text-sm text-muted-foreground">
                      {gap}
                    </li>
                  ))}
                </ul>
              )}
              {view.limitations.length > 0 && (
                <ul className="space-y-1 border-t border-border pt-2">
                  {view.limitations.map((item) => (
                    <li key={item} className="text-xs text-muted-foreground">
                      {item}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </PageShell>
  );
}