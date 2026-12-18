import React, { useEffect, useState, useCallback } from "react";
import {useSearchParams} from "react-router-dom";
import {useQueryClient} from "@tanstack/react-query";
import {invalidateAthleteTrainingViews} from "@/lib/invalidateAthleteTrainingViews";
import {loadCurrentAthletePlan} from "@/services/currentTrainingPlan";
import { base44 } from "@/api/base44Client";
import { ensureProfileLinked } from "@/lib/profileLinkage";
import { Button } from "@/components/ui/button";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Sparkles, ShieldAlert } from "lucide-react";
import HelpLink from "@/components/guide/HelpLink";
import { useCoachInjurySignal } from "@/hooks/useCoachInjurySignal";
import CoachHoldCard from "@/components/dashboard/CoachHoldCard";
import OnboardingFlow from "@/components/dashboard/OnboardingFlow";
import TrainingPlanGenerator from "@/components/trainingplan/TrainingPlanGenerator";
import PlanWeekFocus from "@/components/trainingplan/PlanWeekFocus";
import TrainingPlanTimeline from "@/components/trainingplan/TrainingPlanTimeline";
import TrainingPlanWeeklyBreakdown from "@/components/trainingplan/TrainingPlanWeeklyBreakdown";
import TrainingPlanExtras from "@/components/trainingplan/TrainingPlanExtras";
import AthletePlanAdjustmentReview from "@/components/trainingplan/AthletePlanAdjustmentReview";
import AdaptiveProposalReview from "@/components/trainingplan/AdaptiveProposalReview";
import OngoingPlanCard from "@/components/trainingplan/OngoingPlanCard";
import ReturnProgressionCard from "@/components/trainingplan/ReturnProgressionCard";
import { planCommitBlockReason } from "@/lib/planCommitGate";

export default function TrainingPlan() {
  const queryClient=useQueryClient();
  const [searchParams]=useSearchParams();
  const requestedReflection=searchParams.get("reflectionWorkout");
  const reflectionWorkoutId=typeof requestedReflection==="string"&&
    /^[A-Za-z0-9_-]{1,128}$/.test(requestedReflection)?requestedReflection:null;
  const [loading, setLoading] = useState(true);
  const [athlete, setAthlete] = useState(null);
  const [plan, setPlan] = useState(null);
  const [showGenerator, setShowGenerator] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [commitError, setCommitError] = useState(null);
  const [retirementIncomplete, setRetirementIncomplete] = useState(false);
  const [generatedEvidence, setGeneratedEvidence] = useState(null);
  const [generatedPeriodization, setGeneratedPeriodization] = useState(null);
  const injury = useCoachInjurySignal(athlete?.id);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const user = await base44.auth.me();
      if (!user) { setLoading(false); return; }
      let activeAthlete = null;
      const linkedId = user.data?.verified_athlete_profile_id ?? user.verified_athlete_profile_id;
      if (linkedId) {
        try { activeAthlete = await base44.entities.AthleteProfile.get(linkedId); }
        catch (err) { console.warn("Linked athlete_profile_id not resolvable:", err); activeAthlete = null; }
      }
      if (!activeAthlete) {
        const profiles = await base44.entities.AthleteProfile.filter({ created_by_id: user.id }, "-updated_date", 5);
        activeAthlete = profiles[0] || null;
      }
      if (activeAthlete) {
        await ensureProfileLinked(user, activeAthlete);
        setAthlete(activeAthlete);
        const current=await loadCurrentAthletePlan(base44.entities,activeAthlete.id);
        setPlan(current.plan);
      }
    } catch (e) {
      console.error("TrainingPlan load failed", e);
      setLoadError(true);
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleCommit = async () => {
    if (!plan?.id) return;
    const blocked = planCommitBlockReason(injury);
    if (blocked) { setCommitError(blocked); return; }
    setCommitting(true);
    setCommitError(null);
    try {
      const res = await base44.functions.invoke("commitTrainingPlan", { plan_id: plan.id });
      if (!res.data?.training_plan) throw new Error("Plan activation was not confirmed.");
      setPlan(res.data.training_plan);
      await invalidateAthleteTrainingViews(queryClient);
      setRetirementIncomplete(res.data.previous_schedule_retired === false);
    } catch (e) {
      console.error("Commit failed", e);
      setCommitError(e?.message || "Couldn't commit the plan. Please try again.");
    } finally {
      setCommitting(false);
    }
  };

  if (loading) return <div className="text-center py-20 text-muted-foreground">Loading...</div>;

  if (loadError) {
    return (
      <div className="space-y-4 max-w-xl mx-auto py-12">
        <Alert variant="destructive">
          <ShieldAlert className="w-4 h-4" />
          <AlertTitle>Couldn't load your training plan</AlertTitle>
          <AlertDescription>Something went wrong fetching your plan. Check your connection and try again.</AlertDescription>
        </Alert>
        <Button variant="outline" onClick={() => load()}>Retry</Button>
      </div>
    );
  }

  if (!athlete) {
    // Profile setup happens right here, in the Plan tab, the athlete is never sent to the
    // dashboard or settings and then asked to come back. One short form, then straight on
    // to plan creation.
    return (
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="space-y-1">
          <h1 className="text-xl font-heading font-bold">Build your plan</h1>
          <p className="text-sm text-muted-foreground">
            Your plan is built around your physiology, so we need a few basics first. Fill this in
            and you'll continue straight into plan creation, you won't need to go anywhere else.
          </p>
        </div>
        <OnboardingFlow
          onCreated={(profile) => {
            setAthlete(profile);
            setShowGenerator(true);
          }}
        />
      </div>
    );
  }

  if (!plan || showGenerator) {
    return (
      <div className="space-y-4">
        {plan && (
          <Button variant="ghost" size="sm" onClick={() => setShowGenerator(false)}>← Back to current plan</Button>
        )}
        <TrainingPlanGenerator
          athleteId={athlete.id}
          athlete={athlete}
          onAthleteUpdated={(updated) => setAthlete(updated)}
          onGenerated={(newPlan, evidence, periodization) => {
            setPlan(newPlan);
            setGeneratedEvidence(evidence || null);
            setGeneratedPeriodization(periodization || null);
            void invalidateAthleteTrainingViews(queryClient);
            setShowGenerator(false);
          }}
        />
      </div>
    );
  }

  const isDraft = plan?.status === "draft";
  const holdActive = injury.level === "hold";
  const commitBlockReason = planCommitBlockReason(injury);

  return (
    <div className="space-y-6">
      {isDraft && generatedEvidence?.state === "observational_only" && (
        <section aria-label="Evidence informing this draft" className="rounded-lg border p-4 space-y-2">
          <h2 className="text-sm font-semibold">Why this draft starts here</h2>
          <p className="text-sm text-muted-foreground">
            {generatedEvidence.baseline==="observed_history"
              ? "The weekly duration baseline comes from your recorded recent sessions."
              : "Recorded history is insufficient or uncertain. This draft uses a conservative introductory baseline rather than assuming a proven training capacity."}
          </p>
          <div className="flex flex-wrap gap-2" aria-label="Recorded sports informing plan">
            {Object.entries(generatedEvidence.recorded_sports || {})
              .filter(([,value])=>Number.isInteger(value?.recorded_sessions) &&
                value.recorded_sessions>0)
              .map(([sport,value])=>(
                <span key={sport} className="rounded-md border px-2 py-1 text-xs capitalize">
                  {sport}: {value.recorded_sessions} saved sessions
                </span>
              ))}
          </div>
          {generatedEvidence.recording_evidence?.state==="saved_metadata_only" && (
            <div className="rounded-md bg-muted/40 p-3 space-y-1" aria-label="Recording quality informing this plan">
              <p className="text-xs font-semibold">Recording quality behind this draft</p>
              <p className="text-xs text-muted-foreground">
                {generatedEvidence.recording_evidence.reported_hr_stream_sessions} saved sessions report adequate HR-stream coverage;
                {" "}{generatedEvidence.recording_evidence.estimated_summary_sessions} were estimated from summaries.
                {" "}Original-file archival readback is not verified by plan generation.
              </p>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {generatedPeriodization?.guardrails?.baseline_weekly_minutes != null
              ? `Starting reference: ${generatedPeriodization.guardrails.baseline_weekly_minutes} minutes/week. `
              : ""}
            Review each scheduled workout before activating. No automatic changes have been applied.
          </p>
          {Array.isArray(generatedEvidence.explanatory_notes) &&
            generatedEvidence.explanatory_notes.slice(0,4).map((note,index)=>(
              <p key={index} className="text-xs text-muted-foreground">{note}</p>
            ))}
        </section>
      )}
      {isDraft ? (
        <Alert>
          <Sparkles className="w-4 h-4" />
          <AlertTitle>Review your new plan</AlertTitle>
          <AlertDescription className="flex items-center justify-between flex-wrap gap-3 mt-1">
            <span>This plan is a draft, nothing has been added to your calendar yet. Review the macrocycle below, then confirm to commit it.</span>
            <div className="flex gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={() => setShowGenerator(true)}>Discard & Regenerate</Button>
              <Button size="sm" onClick={handleCommit} disabled={committing || Boolean(commitBlockReason)}>
                {committing ? "Committing..." : "Confirm & Commit to Calendar"}
              </Button>
            </div>
            {commitBlockReason && (
              <p role="status" className="text-xs text-muted-foreground w-full mt-2">{commitBlockReason}</p>
            )}
            {commitError && (
              <p className="text-xs text-destructive w-full mt-2">{commitError}</p>
            )}
          </AlertDescription>
        </Alert>
      ) : (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => setShowGenerator(true)}>Generate New Plan</Button>
        </div>
      )}
      {retirementIncomplete && (
        <Alert>
          <AlertTitle>Your new plan is active</AlertTitle>
          <AlertDescription>Some previous sessions may still appear in your calendar.</AlertDescription>
        </Alert>
      )}
      {!isDraft && plan?.rolling && (
        <OngoingPlanCard plan={plan} onExtended={load} />
      )}
      <ReturnProgressionCard plan={plan} holdActive={holdActive} />
      <section aria-labelledby="current-coaching-status" className="space-y-2">
        <h2
          id="current-coaching-status"
          className="text-xs font-heading font-semibold uppercase tracking-wide text-muted-foreground"
        >
          Current coaching status
        </h2>
        <CoachHoldCard injury={injury} swappedLabel="The running restriction remains active. Saved sessions have not been automatically replaced or approved." />
      </section>

      {!isDraft&&<PlanWeekFocus athleteId={athlete.id} plan={plan} injury={injury}/>}
      {isDraft&&<p className="text-xs text-muted-foreground">Review this draft separately from your current active calendar.</p>}
      <section aria-labelledby="plan-context" className="space-y-3">
        <div className="space-y-1">
          <h2
            id="plan-context"
            className="text-xs font-heading font-semibold uppercase tracking-wide text-muted-foreground"
          >
            Plan context — recorded when generated
          </h2>
          <p className="text-xs text-muted-foreground">
            The summary and sessions below reflect your physiology and coach notes at the time this
            plan was written. They are not a live medical clearance; your current coaching status
            above is what applies today.
          </p>
        </div>
        {holdActive && (
          <p role="status" className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm font-medium">
            Historical plan only — running sessions and progression targets are paused while the coach hold remains active. Week targets are not instructions to resume running or guarantees of recovery.
          </p>
        )}
        <TrainingPlanTimeline plan={plan} holdActive={holdActive} />
        <TrainingPlanWeeklyBreakdown weeklyPlans={plan.weekly_plans || []} />
        <TrainingPlanExtras plan={plan} />
      </section>
      {!isDraft && (
        <>
          <AdaptiveProposalReview
            athleteId={athlete.id}
            disabled={Boolean(commitBlockReason) || injury.level !== "none"}
            onApplied={load}
          />
          <AthletePlanAdjustmentReview
            reflectionWorkoutId={reflectionWorkoutId}
            athleteId={athlete.id}
            disabled={Boolean(commitBlockReason) || injury.level !== "none"}
            onApplied={load}
          />
        </>
      )}
      <div><HelpLink section="plans" label="How training plans work" /></div>
    </div>
  );
}