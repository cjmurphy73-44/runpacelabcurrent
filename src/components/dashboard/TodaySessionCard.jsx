import React, { useEffect, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import ZoneBadge from "@/components/ui/ZoneBadge";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { useFitness } from "@/context/FitnessContext";
import { CheckCircle2, Moon, AlertTriangle } from "lucide-react";
import moment from "moment";
import { Link } from "react-router-dom";
import { useCoachInjurySignal } from "@/hooks/useCoachInjurySignal";
import CoachHoldCard from "@/components/dashboard/CoachHoldCard";

function detectAnomaly(biometricTelemetry) {
  const sorted = [...(biometricTelemetry || [])].sort((a, b) => b.date.localeCompare(a.date));
  const hrvValues = sorted.map((r) => r.hrv_ms).filter((v) => typeof v === "number");
  if (hrvValues.length < 4) return false;
  const baseline = hrvValues.slice(1).reduce((a, b) => a + b, 0) / hrvValues.slice(1).length;
  return hrvValues[0] < baseline * 0.85;
}

export default function TodaySessionCard({ athleteId }) {
  const { biometricTelemetry } = useFitness() || {};
  const injury = useCoachInjurySignal(athleteId);
  const [session, setSession] = useState(undefined);
  const [plan, setPlan] = useState(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!athleteId) return;
    let active = true;
    setLoadError(false);
    (async () => {
      try {
        const todayStr = moment().format("YYYY-MM-DD");
        const [sessions, plans] = await Promise.all([
          base44.entities.TrainingPlanSession.filter({ athlete_id: athleteId, date: todayStr }),
          base44.entities.TrainingPlan.filter({ athlete_id: athleteId, status: "active" }, "-created_date", 1),
        ]);
        if (!active) return;
        setSession(sessions?.[0] || null);
        setPlan(plans?.[0] || null);
      } catch {
        if (!active) return;
        setLoadError(true);
        setSession(null);
        setPlan(null);
      }
    })();
    return () => { active = false; };
  }, [athleteId]);

  const anomaly = detectAnomaly(biometricTelemetry);
  const isRunning = session?.sport?.toLowerCase() === "running";
  // Pace zones in the plan are running-derived, so only apply them to running sessions.
  const paceZone = isRunning ? plan?.pace_zones?.find((z) => z.zone === session?.prescribed_intensity_zone) : null;
  const hrvAdvice = plan?.hrv_framework?.find((f) => /hrv|suppress|low/i.test(f.condition || ""));
  // A coach hold pauses running: the run day is replaced by the hold card, which shows
  // why it is on, lets the athlete read the coach's own words and clear it in one tap.
  const runOnHold = injury.level === "hold" && isRunning;

  return (
    <Card className="h-full border-border shadow-sm">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm text-muted-foreground font-heading uppercase tracking-wide">Today's Session</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <CoachHoldCard
          injury={injury}
          hideWhenNone
          swappedLabel={
            runOnHold
              ? `Today's ${session?.prescribed_duration_minutes ?? ""} min ${session?.prescribed_intensity_zone || ""} run is swapped to rest or very easy cross-training.`
              : "No running today. Keep it to rest or very easy cross-training until you're cleared."
          }
        />

        {loadError ? (
          <Alert role="status">
            <AlertTriangle className="w-4 h-4" />
            <AlertTitle>Today's session unavailable</AlertTitle>
            <AlertDescription>We couldn't load your planned session. This is not confirmation of a rest day; check your plan again shortly.</AlertDescription>
          </Alert>
        ) : session === undefined ? (
          <div className="space-y-2" role="status" aria-live="polite">
            <div className="h-5 w-32 animate-pulse rounded bg-muted" />
            <div className="h-4 w-48 animate-pulse rounded bg-muted" />
            <span className="sr-only">Loading today's planned session</span>
          </div>
        ) : session && !runOnHold ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-2xl font-heading font-bold capitalize">{session.sport}</h3>
              <ZoneBadge zone={session.prescribed_intensity_zone} />
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <div>
                <p className="text-muted-foreground text-xs">Duration</p>
                <p className="font-medium">{session.prescribed_duration_minutes} min</p>
              </div>
              {paceZone?.pace_range && (
                <div>
                  <p className="text-muted-foreground text-xs">Target Pace</p>
                  <p className="font-medium">{paceZone.pace_range}</p>
                </div>
              )}
              {paceZone?.hr_range && (
                <div>
                  <p className="text-muted-foreground text-xs">Target HR</p>
                  <p className="font-medium">{paceZone.hr_range}</p>
                </div>
              )}
              {session.target_power != null && !isRunning && (
                <div>
                  <p className="text-muted-foreground text-xs">Target Power</p>
                  <p className="font-medium">{session.target_power} W</p>
                </div>
              )}
            </div>
            {session.rationale_text && <p className="text-sm text-muted-foreground">{session.rationale_text}</p>}
          </div>
        ) : !session ? (
          <div className="flex flex-col gap-3 rounded-lg bg-muted/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <Moon aria-hidden="true" className="mt-0.5 h-7 w-7 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <p className="font-heading text-lg font-bold">{plan ? "No session recorded for today" : "No active training plan"}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {plan
                    ? "We couldn't find a session assigned to today. Check your plan before treating this as a planned rest day."
                    : "There isn't an active plan linked to your account yet. Your training schedule will appear here once a plan is active."}
                </p>
              </div>
            </div>
            <Link to="/plan" className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border border-border bg-background px-4 py-2 text-sm font-semibold hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2">
              {plan ? "Check plan" : "View training plans"}
            </Link>
          </div>
        ) : null}

        {anomaly && (
          <Alert variant="destructive">
            <AlertTriangle className="w-4 h-4" />
            <AlertTitle>Recovery Alert</AlertTitle>
            <AlertDescription>
              {hrvAdvice?.action || "Your HRV is notably below baseline, consider easing today's intensity or swapping to recovery."}
            </AlertDescription>
          </Alert>
        )}

        {!anomaly && session && !runOnHold && (
          <div className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>No low-HRV alert detected from available readings. This does not confirm recovery or clearance to train; consider your symptoms and current coach guidance.</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}