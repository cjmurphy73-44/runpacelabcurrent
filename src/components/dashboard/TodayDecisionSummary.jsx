import React, { useMemo } from "react";
import { Link } from "react-router-dom";
import { Activity, ArrowRight, HeartPulse, History, Scale } from "lucide-react";
import { useFitness } from "@/context/FitnessContext";
import { buildTodayDecision } from "@/lib/todayDecisionSummary";

/**
 * A three-part answer for the first screen on mobile:
 * recovery signals, load-related form, and the last recorded activity.
 * No new SDK calls or claims of medical clearance.
 */
export default function TodayDecisionSummary({ athlete, workouts = [] }) {
  const fitness = useFitness() || {};
  const decision = useMemo(() => buildTodayDecision({
    athlete, workouts, dailyMetrics: fitness.dailyMetrics,
  }), [athlete, workouts, fitness.dailyMetrics]);

  const readinessFreshness = decision.score === null
    ? 'No current score'
    : decision.readinessAgeDays === 0
      ? 'Recorded today'
      : `Recorded ${decision.readinessAgeDays} days ago`;

  return (
    <section aria-labelledby="today-decision-heading" className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Your training today</p>
          <h2 id="today-decision-heading" className="font-heading text-xl font-semibold">Today at a glance</h2>
        </div>
        <p className="text-xs text-muted-foreground">Training context, not injury clearance</p>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <article className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <HeartPulse aria-hidden="true" className="h-4 w-4" /> Recovery
            </div>
            <span className="rounded-full bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">{readinessFreshness}</span>
          </div>
          <h3 className="mt-3 text-lg font-semibold leading-snug">{decision.readinessLabel}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{decision.readinessDetail}</p>
        </article>
        <article className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Scale aria-hidden="true" className="h-4 w-4" /> Training form
          </div>
          <h3 className="mt-3 text-lg font-semibold leading-snug">Recent load balance</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{decision.formDetail}</p>
          <p className="mt-3 text-xs text-muted-foreground">Based on training load, not recovery or injury status.</p>
        </article>
        <article className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <History aria-hidden="true" className="h-4 w-4" /> Latest activity
          </div>
          <h3 className="mt-3 text-lg font-semibold leading-snug capitalize break-words">{decision.lastWorkout.title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{decision.lastWorkout.detail}</p>
          {decision.lastWorkout.recorded && <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">{decision.lastWorkout.loadEvidence}</p>}
        </article>
      </div>
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold"><Activity aria-hidden="true" className="h-4 w-4" /> {decision.guidance}</p>
          <p className="mt-1 text-xs text-muted-foreground">Follow any clinician or coach restrictions. A score cannot confirm that a foot injury is ready for running.</p>
        </div>
        <Link to="/plan" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
          Today's plan <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}
