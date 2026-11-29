import React from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import ZoneBadge from "@/components/ui/ZoneBadge";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { useFitness } from "@/context/FitnessContext";
import { CalendarDays, Moon, Info } from "lucide-react";
import moment from "moment";
import { useCoachInjurySignal } from "@/hooks/useCoachInjurySignal";
import CoachHoldCard from "@/components/dashboard/CoachHoldCard";
import TodayFocusLine from "@/components/dashboard/TodayFocusLine";
import { observeTodayHrv } from "@/lib/todayRecoveryEvidence";

const SESSION_STATUS = {
  completed: "Completed",
  partial: "Partially completed",
  excess: "Completed above plan",
  skipped: "Skipped",
};


export default function TodaySessionCard({ athlete, schedule }) {
  const { biometricTelemetry } = useFitness() || {};
  const injury = useCoachInjurySignal(athlete.id);
  const today = moment().format("YYYY-MM-DD");
  const todaysSessions = schedule?.sessions.filter(item => item.date === today) ?? [];
  const session = todaysSessions.find(item => !SESSION_STATUS[item.status]) ?? todaysSessions[0];
  const plan = schedule?.plan;
  const workoutId = session && schedule?.workoutBySession[session.id];
  const status = SESSION_STATUS[session?.status];

  const recoveryObservation = observeTodayHrv(biometricTelemetry, today);
  // A running restriction covers the common running variants, not cycling/swimming.
  const isRunning = ["running", "trail_running", "treadmill_running", "trail running", "treadmill running"].includes(
    String(session?.sport ?? "").trim().toLowerCase()
  );
  // Pace zones in the plan are running-derived, so only apply them to running sessions.
  const paceZone = isRunning ? plan?.pace_zones?.find((z) => z.zone === session?.prescribed_intensity_zone) : null;
  // A coach hold pauses running: the run day is replaced by the hold card, which shows
  // why it is on, lets the athlete read the coach's own words and clear it in one tap.
  // Unknown coach status is not clearance to display an executable run target.
  const runOnHold = isRunning && !status &&
    (injury.level === "hold" || injury.loading || injury.unavailable);

  return (
    <Card className="h-full border-border shadow-sm">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-heading">Today's session</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <CoachHoldCard
          injury={injury}
          hideWhenNone
          swappedLabel={
            runOnHold
              ? (injury.level === "hold" ? "Today's planned run is paused. Follow your individual clinical or coaching restrictions; cross-training is not automatically cleared." : "Running restrictions could not be verified. Review your coaching status before following this session.")
              : "A running hold is recorded. Check current restrictions with your coach or clinician before resuming or substituting training."
          }
        />

        {!schedule ? (
          <p role="status" className="text-sm text-muted-foreground">Could not load today’s session.</p>
        ) : !plan ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CalendarDays className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">No active training plan yet.</p>
            </div>
            <Button asChild variant="outline" size="sm" className="min-h-11"><Link to="/plan">Open training plans</Link></Button>
          </div>
        ) : session && !runOnHold ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-2xl font-heading font-bold capitalize">{session.sport}</h3>
              <ZoneBadge zone={session.prescribed_intensity_zone} />
              {status && <span className="text-sm font-medium text-muted-foreground">{status}</span>}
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
            {workoutId && <Link to={`/workouts/${workoutId}`} className="inline-flex min-h-11 items-center text-sm font-medium hover:underline">Review completed workout</Link>}
            {!status && !injury.loading && !injury.unavailable && injury.level === "none" && (
              <TodayFocusLine athlete={athlete} today={today} />
            )}
          </div>
        ) : !session ? (
          <div className="flex items-center gap-3 py-2">
            <Moon className="w-8 h-8 text-primary" />
            <div>
              <p className="font-heading font-bold text-lg">Rest Day</p>
              <p className="text-sm text-muted-foreground">No session is scheduled for today. This does not establish a recovery need or training clearance.</p>
            </div>
          </div>
        ) : null}

        {recoveryObservation.state === "descriptive_only" && (
          <Alert>
            <Info className="w-4 h-4" aria-hidden="true" />
            <AlertTitle>Recorded recovery observation</AlertTitle>
            <AlertDescription>
              HRV {recoveryObservation.hrvMs} ms on {recoveryObservation.observedOn} ({recoveryObservation.source}),
              { " " }{recoveryObservation.percentVsRecordedBaseline >= 0 ? "+" : ""}{recoveryObservation.percentVsRecordedBaseline}%
              versus {recoveryObservation.baselineDays} earlier same-source recorded days.
              { " " }{recoveryObservation.message}
            </AlertDescription>
          </Alert>
        )}

        {todaysSessions.length > 1 && (
          <Link to="/calendar" className="inline-flex min-h-11 items-center text-sm font-medium hover:underline">View all {todaysSessions.length} sessions in Calendar</Link>
        )}
      </CardContent>
    </Card>
  );
}
