import React, { useEffect, useState } from "react";
import { useParams, useLocation, Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/AuthContext";
import { base44 } from "@/api/base44Client";
import { presentSavedSteps } from "@/lib/sessionPrescriptionPresentation";
import { resolvePlannedSessionLink, loadPlanDateCandidates } from "@/lib/plannedSessionLink";
import { useSubscription } from "@/hooks/useSubscription";
import RecordingIntervals from "@/components/workout/RecordingIntervals";
import CorosOriginalRecording from "@/components/workout/CorosOriginalRecording";
import WorkoutFitnessImpact from "@/components/workout/WorkoutFitnessImpact";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import WorkoutOriginalRecording, { useOriginalRecording } from "@/components/workout/WorkoutOriginalRecording";
import WorkoutSessionActions from "@/components/workout/WorkoutSessionActions";
import CyclingPowerScenario from "@/components/workout/CyclingPowerScenario";
import PageShell from "@/components/layout/PageShell";
import SectionHeading from "@/components/layout/SectionHeading";
import { ArrowLeft, Sparkles, Activity as ActivityIcon, HeartPulse, Files, Layers } from "lucide-react";
import { hasVerifiedStreams } from "@/lib/streamValidity";
import { recordingCoverage } from "@/lib/recordingCoverage";
import { hasVerifiedHrCoverage } from "@/lib/workoutRecordingEvidence";
import WorkoutRecordingEvidence from "@/components/workout/WorkoutRecordingEvidence";
import WorkoutReviewLead from "@/components/workout/WorkoutReviewLead";
import WorkoutComparableHistory from "@/components/workout/WorkoutComparableHistory";
import WorkoutAthleteReflection from "@/components/workout/WorkoutAthleteReflection";
import WorkoutReportSummary from "@/components/workout/WorkoutReportSummary";
import PlanVsActualCard from "@/components/workout/PlanVsActualCard";
import WorkoutExecutionEvidence from "@/components/workout/WorkoutExecutionEvidence";
import CoachInterpretation from "@/components/workout/CoachInterpretation";
import { sessionCalories } from "@/lib/workoutAnalytics";
import { splitMetric, splitMetricLabel, splitDistanceText, splitDurationText } from "@/lib/splitMetrics";

// Quantum Polar file-type badges + parse-status pills.
const FILE_TYPE_STYLES = {
  fit: { label: "FIT", chip: "bg-primary/10 text-primary border-primary/30" },
  tcx: { label: "TCX", chip: "bg-teal-50 text-teal-700 border-teal-200" },
  csv: { label: "CSV", chip: "bg-slate-100 text-slate-600 border-slate-300" },
};
const STATUS_STYLES = {
  parsed: { label: "Parsed", pill: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  failed: { label: "Failed",  pill: "bg-rose-50 text-rose-700 border-rose-200" },
  pending: { label: "Pending", pill: "bg-amber-50 text-amber-700 border-amber-200" },
};

function fmtOffset(sec) {
  if (sec == null || isNaN(sec)) return "—";
  const rounded = Math.round(sec);
  const m = Math.floor(rounded / 60);
  const s = rounded % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function ActivityDetail() {
  const { id } = useParams();
  return <WorkoutActivity key={id} id={id} />;
}

function WorkoutActivity({ id }) {
  const { hash } = useLocation();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [workout, setWorkout] = useState(null);
  const [coachView, setCoachView] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [assets, setAssets] = useState(null);
  const [assetError, setAssetError] = useState(false);
  const [feedbackLoading, setFeedbackLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [insightError, setInsightError] = useState("");
  const [planSession, setPlanSession] = useState(null);
  const [planCandidates, setPlanCandidates] = useState(undefined);
  const [athlete, setAthlete] = useState(null);
  const [fitnessRevision, setFitnessRevision] = useState(0);
  const [corosRecordingVerified,setCorosRecordingVerified]=useState(false);
  const [loadRefreshPending, setLoadRefreshPending] = useState(false);
  const [refreshingLoad, setRefreshingLoad] = useState(false);
  const [loadRefreshError, setLoadRefreshError] = useState(false);
  const { plan } = useSubscription();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const hasInlineRecording = hasVerifiedStreams(workout);
  const inlineCoverage = hasInlineRecording ? recordingCoverage(workout) : null;
  const hasCompleteInlineRecording = Boolean(inlineCoverage && !inlineCoverage.partial);
  // A power-only recording can cover the entire workout while still lacking
  // HR channel evidence. Recheck an archived original if HR is incomplete.
  const original = useOriginalRecording(workout,
    hasCompleteInlineRecording && hasVerifiedHrCoverage(workout),coachView);

  const loadedWorkoutId = workout?.id;
  useEffect(() => {
    if (hash === "#recording" && loadedWorkoutId === id && !loading && !loadError) {
      const section = document.getElementById("recording");
      section?.scrollIntoView?.({ block: "start" });
      section?.focus({ preventScroll: true });
    }
  }, [hash, id, loadedWorkoutId, loading, loadError]);

  useEffect(() => {
    let active = true;
    let unsubscribe;
    setLoading(true);
    setLoadError(false);
    const ifActive = update => { if (active) update(); };
    const loadWorkout = async () => {
      try {
        return { workout: await base44.entities.WorkoutSession.get(id) };
      } catch (error) {
        const status = error?.response?.status ?? error?.status;
        if (status !== 404 && status !== 403) throw error;
        try {
          const { data } = await base44.functions.invoke("manageCoachRoster", { action: "workout", workout_id: id });
          return { ...data, readOnly: true };
        } catch (coachError) {
          if ((coachError?.response?.status ?? coachError?.status) === 402) throw error;
          throw coachError;
        }
      }
    };
    loadWorkout().then(({ workout, readOnly, feedback: coachFeedback }) => {
      if (!active) return;
      setWorkout(workout);
      setLoading(false);
      if (!workout) return;
      if (readOnly) {
        setCoachView(true);
        setFeedback(coachFeedback);
        setFeedbackLoading(false);
        setAssets([]);
        return;
      }

      if (workout.training_plan_session_id) {
        base44.entities.TrainingPlanSession.get(workout.training_plan_session_id)
          .then(response => {
            const session = response?.id ? response : response?.data;
            if (session?.id) ifActive(() => setPlanSession(session));
          })
          .catch(() => {});
      }
      // Planned sessions for this workout's own date, used only as context.
      // resolvePlannedSessionLink decides whether any of them can be linked.
      loadPlanDateCandidates(base44.entities.TrainingPlanSession, workout)
        .then(rows => ifActive(() => setPlanCandidates(rows)));
      if ((hasVerifiedStreams(workout) && !workout.zone_bounds_bpm?.length) ||
          (workout.sport === "cycling" && !workout.avg_power) ||
          (workout.avg_hr && !workout.active_calories)) {
        base44.entities.AthleteProfile.get(workout.athlete_id)
          .then(profile => ifActive(() => setAthlete(profile)))
          .catch(() => {});
      }
      base44.entities.WorkoutFeedback.filter({ workout_id: id }, "-created_date", 1)
        .then(rows => ifActive(() => setFeedback(current => current ?? rows[0] ?? null)))
        .catch(() => ifActive(() => setInsightError("Saved coach insights could not be loaded.")))
        .finally(() => ifActive(() => setFeedbackLoading(false)));
      base44.entities.WorkoutAsset.filter({ session_id: id }, "uploaded_at", 50)
        .then(rows => ifActive(() => setAssets(rows)))
        .catch(() => ifActive(() => setAssetError(true)));

      try {
        unsubscribe = base44.entities.WorkoutFeedback.subscribe(event => {
          if (event?.data?.workout_id === id && (event.type === "create" || event.type === "update")) {
            ifActive(() => setFeedback(event.data));
          }
        });
      } catch { /* Live feedback is optional. */ }
    }).catch(error => ifActive(() => {
      const status = error?.response?.status ?? error?.status;
      setLoadError(status !== 404);
      setLoading(false);
    }));
    return () => {
      active = false;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [id, loadAttempt]);

  if (loading) return <div role="status" className="text-center py-20 text-muted-foreground">Loading activity…</div>;

  if (!workout) {
    return (
      <PageShell maxWidth="max-w-2xl">
        <Card>
          <CardContent className="pt-8 text-center space-y-3">
            <p className="text-muted-foreground">{loadError ? "Could not load this workout." : "This activity could not be found."}</p>
            {loadError && <Button onClick={() => setLoadAttempt(attempt => attempt + 1)}>Retry</Button>}
            <Button asChild variant="outline">
              <Link to="/workouts"><ArrowLeft className="w-4 h-4" /> Back to workouts</Link>
            </Button>
          </CardContent>
        </Card>
      </PageShell>
    );
  }

  const feedbackUsesEarlierData = feedback && workout.original_recording_sha256 &&
    feedback.input_recording_sha256 !== workout.original_recording_sha256;

  const handleRetry = async () => {
    if (!workout?.athlete_id || retrying) return;
    setRetrying(true);
    setInsightError("");
    try {
      const { data } = await base44.functions.invoke("postWorkoutAIEvaluation", { workout_id: id, athlete_id: workout.athlete_id });
      if (data?.feedback?.workout_id === id) {
        setFeedback(data.feedback);
      } else {
        const rows = await base44.entities.WorkoutFeedback.filter({ workout_id: id }, "-created_date", 1);
        if (!rows[0]) throw new Error("No feedback received.");
        setFeedback(rows[0]);
      }
    } catch (e) {
      setInsightError((e?.response?.status ?? e?.status) === 429
        ? "Too many new insight requests. Try again in a few minutes."
        : "Could not generate insights. Try again.");
    } finally {
      setRetrying(false);
    }
  };

  const onRecordingSaved = (data) => {
    queryClient.setQueryData(["workout-original-recording", user?.id, id, data.sha256], data.analysis);
    setWorkout(current => ({ ...current, ...data.workout }));
    setLoadRefreshPending(data.training_load_refreshed === false);
    if (data.training_load_refreshed) setFitnessRevision(revision => revision + 1);
  };
  const refreshLoad = async () => {
    setRefreshingLoad(true);
    setLoadRefreshError(false);
    try {
      const { data } = await base44.functions.invoke("recalculateCTLATLTSB", { athlete_id: workout.athlete_id });
      if (!data?.success) throw new Error("Load refresh could not be confirmed.");
      setLoadRefreshPending(false);
      setFitnessRevision(revision => revision + 1);
    } catch {
      setLoadRefreshError(true);
    } finally {
      setRefreshingLoad(false);
    }
  };

  const calories = sessionCalories(workout, athlete);

  const title = workout.sport
    ? workout.sport.charAt(0).toUpperCase() + workout.sport.slice(1) + " session"
    : "Activity";

  const laps = Array.isArray(workout.laps) ? workout.laps : [];
  const hasOriginal = Boolean(workout.original_recording_sha256);
  const canLoadCoros = !coachView && !hasOriginal && workout.source_provider === "coros" && Boolean(workout.provider_activity_id);
  const canAttachRecording = !coachView && !hasOriginal &&
    (!hasCompleteInlineRecording || !hasVerifiedHrCoverage(workout));
  const planLink = resolvePlannedSessionLink({ workout, recordedSession: planSession, candidates: planCandidates });
  const instructions = planLink.state === "linked"
    ? presentSavedSteps(planLink.session || planSession) : null;
  const sortedAssets = [...(Array.isArray(assets) ? assets : [])].sort((a, b) => (SOURCE_PRIORITY_UI[b.file_type] || 0) - (SOURCE_PRIORITY_UI[a.file_type] || 0) || (a.uploaded_at || "").localeCompare(b.uploaded_at || ""));

  return (
    <PageShell maxWidth="max-w-3xl">
      <div className="mb-2">
        <Link to="/workouts" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-4 h-4" /> Workouts
        </Link>
      </div>

      <section className="space-y-4">
        <SectionHeading
          title={title}
          description={`${workout.date || ""}${workout.source_format ? ` · ${workout.source_format.toUpperCase()}` : ""}`}
          icon={ActivityIcon}
        />
        <WorkoutReviewLead workout={workout} verifiedOriginal={Boolean(original.isSuccess || corosRecordingVerified)}
          canRecoverRecording={canAttachRecording} />
        <WorkoutReportSummary workout={workout} calories={calories} />
        <PlanVsActualCard link={planLink} workout={workout} planSession={planSession}
          instructions={instructions} allowNoLink={!coachView} />
        <WorkoutExecutionEvidence workout={workout} athlete={athlete} originalAnalysis={original.data} />
        <WorkoutComparableHistory workout={workout} accountId={user?.id} readOnly={coachView} />
        <WorkoutAthleteReflection workout={workout} accountId={user?.id} readOnly={coachView} />
      </section>

      <section className="space-y-4" id="coach-insight">
        <SectionHeading
          title="Coach interpretation"
          description="What the evidence supports, what it does not, and what to do next."
          icon={Sparkles}
        />
        <CoachInterpretation feedback={feedback} loading={feedbackLoading} retrying={retrying}
          readOnly={coachView} error={insightError} usesEarlierData={feedbackUsesEarlierData}
          onRetry={handleRetry} />
      </section>

      <section className="space-y-4" id="recording" tabIndex={-1} style={{ scrollMarginTop: "5rem" }}>
        <SectionHeading title="Workout recording" icon={HeartPulse} />
        <WorkoutRecordingEvidence workout={workout}
          verifiedOriginal={Boolean(original.isSuccess || corosRecordingVerified)}
          recoveryAvailable={canAttachRecording} />
        <Card>
          <CardContent className="pt-6 space-y-4">
            {!coachView && (
              <WorkoutOriginalRecording
                workout={workout}
                canAttach={!hasCompleteInlineRecording || !hasVerifiedHrCoverage(workout)}
                coverage={original.data?.coverage ?? inlineCoverage}
                onSave={onRecordingSaved}
              />
            )}
            {canLoadCoros ? (
              <CorosOriginalRecording
                workout={workout}
                athlete={athlete}
                hasInlineRecording={hasInlineRecording}
                hasCompleteInlineRecording={hasCompleteInlineRecording}
                onVerified={()=>setCorosRecordingVerified(true)}
                onRestored={(metrics, loadRefreshed) => {
                  setWorkout(current => ({ ...current, ...metrics }));
                  if (loadRefreshed) setFitnessRevision(revision => revision + 1);
                }}
              />
            ) : (
              <>
                {original.isFetching && <p role="status" className="text-sm text-muted-foreground">Reading the saved recording…</p>}
                {original.isError && <div className="flex flex-wrap items-center gap-2">
                  <p role="alert" className="text-sm text-muted-foreground">Could not verify the saved recording.</p>
                  <Button size="sm" variant="outline" onClick={() => original.refetch()}>Retry</Button>
                </div>}
                {!coachView && workout.source_provider === "coros" && !workout.provider_activity_id && !hasInlineRecording && (
                  <p className="text-sm text-muted-foreground">This workout has no COROS activity ID for an exact recording lookup.</p>
                )}
                <RecordingIntervals workout={workout} windowsByDuration={original.data?.windows} />
              </>
            )}
            {loadRefreshPending && (
              <div className="flex flex-wrap items-center gap-2">
                <p role="status" className="text-sm text-muted-foreground">Recording saved. Fitness history still needs a refresh.</p>
                <Button variant="outline" size="sm" onClick={refreshLoad} disabled={refreshingLoad}>
                  {refreshingLoad ? "Refreshing…" : "Refresh fitness history"}
                </Button>
                {loadRefreshError && <p role="alert" className="text-sm text-destructive">Fitness history could not be refreshed. Try again.</p>}
              </div>
            )}
            {workout.sport === "cycling" && !coachView && <CyclingPowerScenario workout={workout} athlete={athlete} />}
          </CardContent>
        </Card>
        {!coachView && <WorkoutFitnessImpact key={fitnessRevision} workout={workout} athleteId={workout.athlete_id} />}
      </section>

      {!coachView && (sortedAssets.length > 0 || assetError) && <section className="space-y-4">
        <SectionHeading
          title="Imported files"
          icon={Files}
        />
        <Card>
          <CardContent className="pt-6">
            {assetError ? (
              <p className="text-sm text-muted-foreground">Attached files could not be loaded.</p>
            ) : (
              <ul className="divide-y divide-border">
                {sortedAssets.map((a) => {
                  const ft = FILE_TYPE_STYLES[a.file_type] || FILE_TYPE_STYLES.csv;
                  const st = STATUS_STYLES[a.parsing_status] || STATUS_STYLES.pending;
                  return (
                    <li key={a.id} className="flex flex-wrap items-center gap-3 py-3">
                      <span className={`inline-flex items-center justify-center min-w-[3rem] px-2 py-1 rounded border text-[11px] font-mono font-semibold tracking-wide ${ft.chip}`}>
                        {ft.label}
                      </span>
                      <span className="font-mono text-sm text-foreground truncate max-w-[16rem]" title={a.file_name}>{a.file_name}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{a.uploaded_at ? new Date(a.uploaded_at).toLocaleString() : "—"}</span>
                      <span className={`ml-auto inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-medium ${st.pill}`}>{st.label}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>}

      {laps.length > 0 && (
        <section className="space-y-4">
          <SectionHeading
            title="Lap splits"
            description="Reconciled lap segments unified from the bound assets."
            icon={Layers}
          />
          <Card>
            <CardContent className="pt-6">
              <p className="mb-3 text-xs text-muted-foreground">Split averages use recorded lap distance and elapsed time when both are available. Device speed is a fallback and can use a different moving-time basis.</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground border-b border-border">
                      <th className="py-2 pr-4 font-medium">#</th>
                      <th className="py-2 pr-4 font-medium">Start</th>
                      <th className="py-2 pr-4 font-medium">Duration</th>
                      <th className="py-2 pr-4 font-medium">Distance</th>
                      <th className="py-2 pr-4 font-medium">Avg HR</th>
                      <th className="py-2 pr-4 font-medium">{splitMetricLabel(workout.sport)}</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono tabular-nums">
                    {laps.map((l, i) => (
                      <tr key={i} className="border-b border-border last:border-0">
                        <td className="py-2 pr-4 text-muted-foreground">{(l.lap_index ?? i) + 1}</td>
                        <td className="py-2 pr-4">{fmtOffset(l.start_time_offset_s)}</td>
                        <td className="py-2 pr-4">{splitDurationText(l.duration_s)}</td>
                        <td className="py-2 pr-4">{splitDistanceText(l.distance_km)}</td>
                        <td className="py-2 pr-4">{l.avg_hr ?? "—"}</td>
                        <td className="py-2 pr-4">{splitMetric(l, workout.sport).text}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </section>
      )}

      {!coachView && <WorkoutSessionActions workout={workout} onSaved={(updated) => {
        setWorkout(updated);
        setFitnessRevision(revision => revision + 1);
      }} />}
    </PageShell>
  );
}

const SOURCE_PRIORITY_UI = { fit: 4, tcx: 3, csv: 2, manual: 1 };