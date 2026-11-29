import React, { useMemo, useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useFitness } from "@/context/FitnessContext";
import RecoverySourceBadge from "@/components/dashboard/RecoverySourceBadge";
import { base44 } from "@/api/base44Client";
import { ShieldCheck } from "lucide-react";
import { presentReadiness } from "@/lib/readinessPresentation";

export default function ReadinessScoreCard() {
  const { dailyMetrics } = useFitness();
  const [serverReadiness, setServerReadiness] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const today = useMemo(() => {
    const dates = Array.isArray(dailyMetrics) ? dailyMetrics : [];
    return [...dates].filter(r=>typeof r?.date==="string")
      .sort((a,b)=>b.date.localeCompare(a.date))[0] ?? null;
  }, [dailyMetrics]);

  useEffect(() => {
    let cancelled = false;
    setServerReadiness(null);
    setLoadFailed(false);
    base44.functions.invoke("physiologyCompute", {})
      .then((res) => {
        if (cancelled) return;
        const data = res?.data ?? res;
        if (data?.readiness) setServerReadiness(data.readiness);
        else setLoadFailed(true);
      })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [today?.id,today?.date,today?.updated_date]);

  const view = presentReadiness(serverReadiness);
  const providerDate = typeof today?.date==="string" ? today.date.slice(0,10) : null;
  const deviceScore = Number.isFinite(today?.provider_readiness_score) &&
    today.provider_readiness_score >=0 && today.provider_readiness_score <=100 &&
    providerDate===view.observedOn ? today.provider_readiness_score : null;
  const providerSource = today?.provider_readiness_source ?? today?.recovery_source ?? null;

  return <Card>
    <CardHeader>
      <CardTitle className="text-sm font-heading flex items-center justify-between">
        <span>Readiness estimate</span>
        {view.state==="current" && <ShieldCheck className="h-4 w-4 text-primary" aria-label="Server-calculated estimate"/>}
      </CardTitle>
    </CardHeader>
    <CardContent className="space-y-3">
      {loadFailed ? (
        <Badge variant="secondary">Readiness unavailable</Badge>
      ) : view.state==="loading" ? (
        <p role="status" className="text-sm text-muted-foreground">Checking recovery signals…</p>
      ) : view.state==="stale" ? (
        <div role="status" className="space-y-1">
          <Badge variant="secondary">Recovery readings outdated</Badge>
          <p className="text-xs text-muted-foreground">Last recorded {view.observedOn??"date unknown"}. An earlier readiness score is not a current measurement.</p>
        </div>
      ) : view.state!=="current" ? (
        <div role="status" className="space-y-1">
          <Badge variant="secondary">Recovery data needed</Badge>
          <p className="text-xs text-muted-foreground">Recent measurements and sufficient evidence are required. Missing readings do not establish fatigue or recovery.</p>
        </div>
      ) : <>
        <div className="flex items-baseline gap-2">
          <span className="text-3xl font-bold font-heading tabular-nums">{view.score}</span>
          <span className="text-xs text-muted-foreground">/ 100 modelled estimate</span>
        </div>
        <Badge variant="secondary">{view.label}</Badge>
        <p className="text-xs text-muted-foreground">Based on {view.signalCount??"unknown"} recorded signal(s){view.hasBaseline?" with an available baseline":"; personal baseline incomplete"}. Observed {view.observedOn}.</p>
        {deviceScore!==null && <div className="border-t pt-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            {providerSource && <RecoverySourceBadge source={providerSource}/>}
            Device-reported readiness: {deviceScore}.
          </span>
          <p className="mt-1">Different models are not directly comparable.</p>
        </div>}
        <p className="text-xs text-muted-foreground">
          This is an estimate from recorded recovery signals, not a diagnosis of fatigue, injury risk, fitness, or clearance to train. It does not automatically change your plan.
        </p>
      </>}
    </CardContent>
  </Card>;
}
