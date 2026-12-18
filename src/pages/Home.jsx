import React, { lazy, Suspense, useEffect, useState, useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { shouldRefreshAthleteHome } from "@/lib/athleteHomeFreshness";
import { invalidateAthleteTrainingViews } from "@/lib/invalidateAthleteTrainingViews";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { loadActiveSchedule } from "@/services/activeSchedule";
import moment from "moment";
import OnboardingFlow from "@/components/dashboard/OnboardingFlow";
import { resolveHomeAthleteProfile } from "@/lib/resolveHomeAthleteProfile";
const FitnessStats = lazy(() => import("@/components/dashboard/FitnessStats"));
import FitnessSourceNotice from "@/components/dashboard/FitnessSourceNotice";
import RecentWorkouts from "@/components/dashboard/RecentWorkouts";
const CoachMessageFeed = lazy(() => import("@/components/dashboard/CoachMessageFeed"));
const WeeklySummary = lazy(() => import("@/components/dashboard/WeeklySummary"));
const RecoveryLab = lazy(() => import("@/components/dashboard/RecoveryLab"));
const DataCommandCenter = lazy(() => import("@/components/dashboard/DataCommandCenter"));
const CoachAdvice = lazy(() => import("@/components/dashboard/CoachAdvice"));
const BaselineHistoryMatrix = lazy(() => import("@/components/dashboard/BaselineHistoryMatrix"));
import ReadinessScoreCard from "@/components/dashboard/ReadinessScoreCard";
const AutonomicStressCard = lazy(() => import("@/components/dashboard/AutonomicStressCard"));
const SleepEnergyCard = lazy(() => import("@/components/dashboard/SleepEnergyCard"));
const HolisticFactorsLog = lazy(() => import("@/components/dashboard/HolisticFactorsLog"));
import TodaySessionCard from "@/components/dashboard/TodaySessionCard";
import HomeTrainingWeek from "@/components/dashboard/HomeTrainingWeek";
const WeeklyVolumeLine = lazy(() => import("@/components/dashboard/WeeklyVolumeLine"));
import DashboardGreeting from "@/components/dashboard/DashboardGreeting";
import WeeklyIntelligenceCard from "@/components/dashboard/WeeklyIntelligenceCard";
import AdaptationOutlookCard from "@/components/dashboard/AdaptationOutlookCard";

const HorizonStrip = lazy(() => import("@/components/dashboard/HorizonStrip"));
const LoadFatigueChart = lazy(() => import("@/components/dashboard/LoadFatigueChart"));

import DashboardRangeControls from "@/components/dashboard/DashboardRangeControls";
import { FitnessProvider } from "@/context/FitnessContext";
import { useUIPreferences } from "@/context/UIPreferencesContext";
import { useAuth } from "@/lib/AuthContext";
import CollapsibleSection from "@/components/ui/CollapsibleSection";
import PageShell from "@/components/layout/PageShell";
import SectionHeading from "@/components/layout/SectionHeading";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "@/components/ui/accordion";
import WidgetBoundary from "@/components/common/WidgetBoundary";
const WorkoutLogWizard = lazy(() => import("@/components/workout/WorkoutLogWizard"));
const CalibrationMeter = lazy(() => import("@/components/dashboard/CalibrationMeter"));
import FirstDataPanel from "@/components/onboarding/FirstDataPanel";
import PlannedActualReconciliation from "@/components/dashboard/PlannedActualReconciliation";
const CoachBriefing = lazy(() => import("@/components/dashboard/CoachBriefing"));
import AthleteEvidencePanel from "@/components/dashboard/AthleteEvidencePanel";
const PhysiologyStrip = lazy(() => import("@/components/dashboard/PhysiologyStrip"));
import WearableSyncBar from "@/components/dashboard/WearableSyncBar";
import AnomalyAlertBanner from "@/components/dashboard/AnomalyAlertBanner";
const AISynthesisCard = lazy(() => import("@/components/dashboard/AISynthesisCard"));
import { TrendingUp, Activity, MessageCircle, HeartPulse, ArrowRight, Plus, Upload, LogIn } from "lucide-react";

export default function Home() {
  const { user, redirectToLogin } = useAuth();
  return <AthleteHome key={user?.id ?? "signed-out"} user={user} redirectToLogin={redirectToLogin} />;
}

function AthleteHome({ user, redirectToLogin }) {
  const queryClient = useQueryClient();
  const lastDataSuccess = useRef(Date.now());
  const homeRefreshBusy = useRef(false);
  const [refreshingBackground, setRefreshingBackground] = useState(false);
  const [loading, setLoading] = useState(true);
  const [athlete, setAthlete] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [workouts, setWorkouts] = useState(null);
  const [refreshIssue, setRefreshIssue] = useState(false);
  const [messages, setMessages] = useState([]);
  const [loadTimelineWorkouts, setLoadTimelineWorkouts] = useState([]);
  const [schedule, setSchedule] = useState(null);
  const [manualOpen, setManualOpen] = useState(false);

  const { isGeek } = useUIPreferences();

  const loadAthleteData = useCallback(async (athleteId, initialProfile) => {
    const [freshAthlete, [workoutsResult, messageResult, planResult]] = await Promise.all([
      initialProfile ?? resolveHomeAthleteProfile(base44.entities.AthleteProfile,user).then(result=>{
        if(!result.profile||result.profile.id!==athleteId)
          throw new Error("Existing athlete profile could not be reconciled");
        return result.profile;
      }),
      Promise.allSettled([
        base44.entities.WorkoutSession.filter({ athlete_id: athleteId }, "-date", 60, 0, [
          "id", "athlete_id", "date", "sport", "duration_minutes", "duration_seconds", "distance_km", "avg_hr", "session_trimp", "session_tss", "load_source",
        ]),
        base44.entities.CoachMessage.filter({ athlete_id: athleteId }, "-created_date", 10),
        loadActiveSchedule(athleteId, moment().format("YYYY-MM-DD"), moment().add(7, "days").format("YYYY-MM-DD")),
      ]),
    ]);
    setAthlete(freshAthlete);
    const workoutResponse = workoutsResult.status === "fulfilled" ? workoutsResult.value : null;
    const recentWorkouts = Array.isArray(workoutResponse) ? workoutResponse : workoutResponse?.data;
    const historyAvailable = Array.isArray(recentWorkouts) &&
      recentWorkouts.every(workout => workout?.athlete_id === athleteId);
    if (historyAvailable) {
      setWorkouts(recentWorkouts.slice(0, 5));
      setLoadTimelineWorkouts(recentWorkouts);
    }
    const messageResponse = messageResult.status === "fulfilled" ? messageResult.value : null;
    const coachMessages = Array.isArray(messageResponse) ? messageResponse : messageResponse?.data;
    const coachingAvailable = Array.isArray(coachMessages) &&
      coachMessages.every(message => message?.athlete_id === athleteId);
    setMessages(coachingAvailable ? coachMessages : []);
    setRefreshIssue(!historyAvailable || !coachingAvailable || planResult.status === "rejected");
    setSchedule(planResult.status === "fulfilled" ? planResult.value : null);
    if (historyAvailable) lastDataSuccess.current = Date.now();
    return historyAvailable;
  }, [user]);

  const refreshDashboard = useCallback(async (athleteId) => {
    try {
      const refreshed = await loadAthleteData(athleteId);
      await invalidateAthleteTrainingViews(queryClient);
      return refreshed;
    } catch {
      setRefreshIssue(true);
      return false;
    }
  }, [loadAthleteData,queryClient]);

  useEffect(() => {
    if (!athlete?.id || !user?.id) return;
    let mounted = true;
    const refreshOnReturn = async () => {
      if (!shouldRefreshAthleteHome({now:Date.now(),lastSuccess:lastDataSuccess.current,
        visible:document.visibilityState === "visible",online:navigator.onLine !== false,
        inFlight:homeRefreshBusy.current})) return;
      homeRefreshBusy.current = true;
      if(mounted)setRefreshingBackground(true);
      try { await refreshDashboard(athlete.id); }
      finally {homeRefreshBusy.current = false;if(mounted)setRefreshingBackground(false);}
    };
    const interval = window.setInterval(()=>{void refreshOnReturn();},60_000);
    const focus = () => {void refreshOnReturn();};
    window.addEventListener("focus",focus);
    document.addEventListener("visibilitychange",focus);
    return () => {mounted=false;window.clearInterval(interval);
      window.removeEventListener("focus",focus);
      document.removeEventListener("visibilitychange",focus);};
  }, [athlete?.id,user?.id,refreshDashboard]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!user) return; // signed-out, show the sign-in prompt below
        const resolved = await resolveHomeAthleteProfile(base44.entities.AthleteProfile,user);
        if(cancelled)return;
        if(!resolved.profile && !resolved.canBeginOnboarding){
          setLoadError(true);
          return;
        }
        if (resolved.profile) {
          const profile=resolved.profile;
          setAthlete(profile);
          await loadAthleteData(profile.id, profile);
        }
        // No profile found is NOT an error, it means onboarding is required.
        // Only a thrown query counts as a loadError (transient RLS/network blip),
        // which must show a retry, not the onboarding wall (avoids duplicate creation).
      } catch (err) {
        console.error("Dashboard data load failed:", err);
        if (!cancelled) setLoadError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [loadAthleteData, user]);

  if (loading) {
    return (
      <PageShell maxWidth="max-w-7xl">
        <div className="space-y-6">
          <div className="h-9 w-72 rounded-md bg-muted animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[0, 1, 2].map((i) => <div key={i} className="h-28 rounded-lg border border-border bg-card animate-pulse" />)}
          </div>
          <div className="h-64 rounded-lg border border-border bg-card animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="h-40 rounded-lg border border-border bg-card animate-pulse" />
            <div className="h-40 rounded-lg border border-border bg-card animate-pulse" />
          </div>
        </div>
      </PageShell>
    );
  }

  if (!user) {
    return (
      <div className="flex items-center justify-center py-20">
        <Card className="max-w-sm text-center">
          <CardContent className="pt-8 pb-8 space-y-4">
            <div className="mx-auto w-12 h-12 rounded-full bg-accent flex items-center justify-center">
              <LogIn className="w-6 h-6 text-accent-foreground" />
            </div>
            <h2 className="text-lg font-heading font-semibold">Sign in to view your dashboard</h2>
            <p className="text-sm text-muted-foreground">
              Your training, recovery and readiness insights live here. Sign in to load your athlete profile.
            </p>
            <Button onClick={redirectToLogin} className="gap-2">
              <LogIn className="w-4 h-4" /> Sign in
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!athlete) {
    if (loadError) {
      // The profile query itself failed (transient RLS/network blip). Showing onboarding
      // here would let the user create a duplicate profile, so offer a retry instead.
      return (
        <div className="py-8 max-w-md mx-auto">
          <Card className="border-dashed text-center">
            <CardContent className="pt-8 pb-8 space-y-4">
              <div className="mx-auto w-12 h-12 rounded-full bg-accent flex items-center justify-center">
                <Activity className="w-6 h-6 text-accent-foreground" />
              </div>
              <h2 className="text-lg font-heading font-semibold">Couldn't reach your profile</h2>
              <p className="text-sm text-muted-foreground">We hit a snag loading your data. This is usually momentary, try again.</p>
              <Button onClick={() => window.location.reload()}>Retry</Button>
            </CardContent>
          </Card>
        </div>
      );
    }
    return (
      <div className="py-8">
        <OnboardingFlow onCreated={(profile) => { setAthlete(profile); refreshDashboard(profile.id); }} />
      </div>
    );
  }

  const isEmpty = workouts?.length === 0;

  return (
    <FitnessProvider athleteId={athlete.id}>
      <PageShell maxWidth="max-w-7xl">
        <FitnessSourceNotice />
        {refreshingBackground && <p role="status" className="mb-2 text-xs text-muted-foreground">Checking for newly synced training…</p>}
        {refreshIssue && (
          <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
            Some dashboard data could not be refreshed.
            <Button size="sm" variant="outline" onClick={() => refreshDashboard(athlete.id)}>Retry refresh</Button>
          </div>
        )}
        {isEmpty && schedule !== null && !schedule?.plan ? (
          <section className="space-y-6">
            <FirstDataPanel
              athlete={athlete}
              onAddManual={() => setManualOpen(true)}
              onRefresh={() => refreshDashboard(athlete.id)}
            />
          </section>
        ) : (
          <>
          <div className="space-y-4 sm:space-y-5">
          <DashboardGreeting athlete={athlete} />
          <WidgetBoundary name="Weekly intelligence">
            <WeeklyIntelligenceCard athleteId={athlete.id} />
          </WidgetBoundary>
          <WidgetBoundary name="Training response">
            <AdaptationOutlookCard athleteId={athlete.id} />
          </WidgetBoundary>
          <section className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <WidgetBoundary name="Today's session"><TodaySessionCard athlete={athlete} schedule={schedule} /></WidgetBoundary>
            <WidgetBoundary name="Readiness score"><ReadinessScoreCard /></WidgetBoundary>
          </section>
        <section className="space-y-3">
          <SectionHeading
            title="Recent workouts"
            icon={Activity}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setManualOpen(true)} className="min-h-11">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Log workout
                </Button>
                <Button asChild variant="outline" size="sm" className="min-h-11">
                  <Link to="/import#workout-files"><Upload aria-hidden="true" /> Import file</Link>
                </Button>
              </div>
            }
          />
          <WidgetBoundary name="Recent workouts"><RecentWorkouts workouts={workouts ?? []} /></WidgetBoundary>
        </section>

          <section>
            <WidgetBoundary name="Training week"><HomeTrainingWeek schedule={schedule} /></WidgetBoundary>
          </section>
          <section>
            <WidgetBoundary name="Wearable sync"><WearableSyncBar onSynced={() => refreshDashboard(athlete.id)} /></WidgetBoundary>
          </section>
          <AnomalyAlertBanner />

        <section className="space-y-3">
          <WidgetBoundary name="Recorded training evidence"><AthleteEvidencePanel athlete={athlete} savedWorkouts={loadTimelineWorkouts} /></WidgetBoundary>
        </section>

        <CollapsibleSection title="Coaching"
          subtitle="Briefing and next steps, when you want them"
          icon={MessageCircle} defaultOpen={false}>
          <div className="flex justify-end">
            <Link to="/coach" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium hover:underline">
              Open coach <ArrowRight className="h-4 w-4 text-primary" aria-hidden="true" />
            </Link>
          </div>
          <Suspense fallback={<p className="text-xs text-muted-foreground">Loading coaching summary…</p>}><WidgetBoundary name="Coach briefing"><CoachBriefing athlete={athlete} /></WidgetBoundary></Suspense>
        </CollapsibleSection>

        {/* 4, Coach notes (collapsible) */}
        <CollapsibleSection
          title="Coach notes"
          subtitle="Historical observations and messages"
          icon={MessageCircle}
          defaultOpen={false}
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <Suspense fallback={<p className="text-xs text-muted-foreground">Loading coach notes…</p>}>
              <WidgetBoundary name="Coach advice"><CoachAdvice /></WidgetBoundary>
              <WidgetBoundary name="Coach message feed"><CoachMessageFeed messages={messages} /></WidgetBoundary>
            </Suspense>
          </div>
        </CollapsibleSection>

        {/* 5, Load & Form (deep, collapses in Simplified mode) */}
        <CollapsibleSection
          title={isGeek ? "Load & Form (CTL / ATL / TSB)" : "Modelled training load over time"}
          subtitle={isGeek ? "Modelled chronic, acute and balance of training stress" : "Recorded load response, not a fitness or recovery diagnosis"}
          icon={TrendingUp}
          deep
        >
          <Suspense fallback={<p className="text-xs text-muted-foreground">Loading training trends…</p>}>
            <WidgetBoundary name="Weekly volume"><WeeklyVolumeLine athleteId={athlete.id} /></WidgetBoundary>
            <WidgetBoundary name="Load & fatigue chart"><LoadFatigueChart completedSessions={loadTimelineWorkouts} plannedWorkouts={schedule?.sessions ?? []} /></WidgetBoundary>
            <WidgetBoundary name="Horizon strip"><HorizonStrip athleteId={athlete.id} /></WidgetBoundary>
          </Suspense>
        </CollapsibleSection>

        {/* 6, Planned vs. Actual (collapsible) */}
        <CollapsibleSection
          title="Planned vs. Actual"
          subtitle="Reconciliation across your recent sessions"
          deep
        >
          <WidgetBoundary name="Planned vs actual">
            <PlannedActualReconciliation athleteId={athlete.id} activePlanId={schedule?.plan?.id} onScheduleChanged={refreshDashboard} />
          </WidgetBoundary>
        </CollapsibleSection>

        {/* 7, Recovery & Readiness (collapsible) */}
        <CollapsibleSection
          title="Recovery & Readiness"
          subtitle={isGeek ? "Sleep, HRV, autonomic stress & lifestyle" : "Sleep, recovery signal & how you feel"}
          icon={HeartPulse}
          deep
        >
          <Suspense fallback={<p className="text-xs text-muted-foreground">Loading recovery insights…</p>}>
            <WidgetBoundary name="Physiology strip"><PhysiologyStrip athlete={athlete} /></WidgetBoundary>
            <WidgetBoundary name="Calibration meter"><CalibrationMeter athlete={athlete} athleteId={athlete.id} /></WidgetBoundary>
            <WidgetBoundary name="AI synthesis"><AISynthesisCard athleteId={athlete.id} /></WidgetBoundary>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <WidgetBoundary name="Sleep & energy"><SleepEnergyCard /></WidgetBoundary>
              <WidgetBoundary name="Autonomic stress"><AutonomicStressCard /></WidgetBoundary>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <WidgetBoundary name="Recovery lab"><RecoveryLab athleteId={athlete.id} /></WidgetBoundary>
              <WidgetBoundary name="Holistic factors"><HolisticFactorsLog athleteId={athlete.id} /></WidgetBoundary>
            </div>
          </Suspense>
        </CollapsibleSection>

          </div>
          </>
        )}
        {/* Advanced metrics (Geek mode only) */}
        {isGeek && !isEmpty && (
          <Card className="mt-8">
            <CardContent className="pt-6">
              <Accordion type="single" collapsible defaultValue="advanced">
                <AccordionItem value="advanced" className="border-0">
                  <AccordionTrigger className="text-base font-heading font-semibold">Advanced metrics</AccordionTrigger>
                  <AccordionContent className="space-y-8 pt-4">
                    <Suspense fallback={<p className="text-xs text-muted-foreground">Loading advanced metrics…</p>}>
                      <WidgetBoundary name="Dashboard range controls"><DashboardRangeControls /></WidgetBoundary>
                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        <div className="lg:col-span-2">
                          <WidgetBoundary name="Fitness stats"><FitnessStats athlete={athlete} /></WidgetBoundary>
                        </div>
                        <WidgetBoundary name="Baseline history"><BaselineHistoryMatrix athleteId={athlete.id} /></WidgetBoundary>
                      </div>
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <WidgetBoundary name="Weekly summary"><WeeklySummary /></WidgetBoundary>
                        <WidgetBoundary name="Data command center"><DataCommandCenter athleteId={athlete.id} /></WidgetBoundary>
                      </div>
                    </Suspense>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </CardContent>
          </Card>
        )}
      </PageShell>
      {manualOpen && (
        <Suspense fallback={null}>
          <WorkoutLogWizard
            key={`${user?.id}:${athlete.id}`}
            open={manualOpen}
            onClose={() => setManualOpen(false)}
            athleteId={athlete.id}
            onSaved={() => { void refreshDashboard(athlete.id); }}
          />
        </Suspense>
      )}
    </FitnessProvider>
  );
}