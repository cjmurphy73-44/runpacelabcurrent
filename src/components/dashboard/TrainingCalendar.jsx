import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import moment from "moment";
import { ChevronLeft, ChevronRight, Download, ShieldCheck } from "lucide-react";
import { downloadWorkoutFile } from "@/services/workoutExport";
import { Button } from "@/components/ui/button";
import { useCoachInjurySignal } from "@/hooks/useCoachInjurySignal";
import CoachHoldCard from "@/components/dashboard/CoachHoldCard";
import { useSubscription } from "@/hooks/useSubscription";
import FeatureGate from "@/components/billing/FeatureGate";
import { loadActiveSchedule } from "@/services/activeSchedule";
import { summarizeScheduleWeek } from "@/lib/weeklySchedulePresentation";
import { sportLabel } from "@/lib/sportCatalog";
import {presentSavedSteps,presentSavedTargets} from "@/lib/sessionPrescriptionPresentation";

const STATUS={completed:"Completed",partial:"Partially completed",
 excess:"Completed above plan",skipped:"Skipped",pending:"Planned"};
const running=s=>/run|trail|treadmill/i.test(String(s?.sport||""));
const isRest=s=>String(s?.session_type||"").toLowerCase()==="rest"||
 String(s?.sport||"").toLowerCase()==="rest";

export default function TrainingCalendar({ athleteId, accountId, startDate, onChangeWeek }) {
  const injury = useCoachInjurySignal(athleteId);
  const { plan } = useSubscription();
  const today = moment().format("YYYY-MM-DD");
  const days = Array.from({length:7},(_,i)=>moment(startDate).add(i,"days").format("YYYY-MM-DD"));
  const schedule = useQuery({
    queryKey:["active-schedule",accountId,athleteId,startDate],
    queryFn:()=>loadActiveSchedule(athleteId,startDate,days[6]),
    enabled:Boolean(athleteId),retry:false,
  });
  const view=schedule.data?summarizeScheduleWeek(schedule.data,days):null;
  const activePlan=schedule.data?.plan;
  const workoutBySession=schedule.data?.workoutBySession??{};
  const actualBySession=schedule.data?.actualBySession??{};

  return <div className="space-y-5">
    <CoachHoldCard injury={injury} compact hideWhenNone
      swappedLabel="Running restrictions require review. Planned sessions have not been automatically replaced."/>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="font-heading text-lg font-semibold tracking-tight">
          {startDate===today?"Your next seven days":`From ${moment(startDate).format("D MMM YYYY")}`}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">Your saved plan, session by session. No changes are made here.</p>
      </div>
      <nav aria-label="Calendar week navigation" className="flex items-center gap-1.5">
        <Button size="sm" variant="outline" aria-label="Previous week"
         onClick={()=>onChangeWeek(moment(startDate).subtract(7,"days").format("YYYY-MM-DD"))}>
         <ChevronLeft className="h-4 w-4" aria-hidden="true"/>
        </Button>
        <Button size="sm" variant="outline" className="min-h-10" onClick={()=>onChangeWeek(today)}>Today</Button>
        <Button size="sm" variant="outline" aria-label="Next week"
         onClick={()=>onChangeWeek(moment(startDate).add(7,"days").format("YYYY-MM-DD"))}>
         <ChevronRight className="h-4 w-4" aria-hidden="true"/>
        </Button>
      </nav>
    </div>
    {schedule.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading your training week…</p>
     : schedule.isError||view?.state==="unavailable" ? <div role="status" className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-muted-foreground">Your saved schedule could not be verified.</p>
      <Button size="sm" variant="outline" onClick={()=>void schedule.refetch()}>Retry</Button>
     </div>
     : !activePlan ? <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4">
      <p className="text-sm text-muted-foreground">No active training plan. Your workouts are still available in Workout History.</p>
      <Button asChild size="sm" variant="outline"><Link to="/plan">Explore plans</Link></Button>
     </div>
     : <>
       <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-border bg-secondary/30 px-4 py-3 text-xs text-muted-foreground">
         <span><strong className="text-base font-semibold text-foreground tabular-nums">{view.sessionCount}</strong> saved sessions</span>
         <span><strong className="text-base font-semibold text-foreground tabular-nums">{view.resolvedCount}</strong> resolved</span>
         <span><strong className="text-base font-semibold text-foreground tabular-nums">{Math.round(view.plannedMinutes)}</strong> planned minutes</span>
         <FeatureGate feature="adaptive_replan" plan={plan} compact>
           <Link to="/plan" className="ml-auto inline-flex min-h-10 items-center gap-1 font-semibold text-primary hover:underline">
             <ShieldCheck className="h-4 w-4" aria-hidden="true"/> Review plan
           </Link>
         </FeatureGate>
       </div>
       <div aria-label="Saved sessions for this training week" className="grid gap-3 md:grid-cols-2">
         {view.days.map(day=><section key={day.date} aria-label={moment(day.date).format("dddd D MMMM")}
           className={`min-w-0 rounded-xl border p-4 ${day.date===today?"border-primary/50 bg-primary/5":"border-border bg-card"}`}>
           <div className="flex items-center justify-between gap-2">
             <h3 className="font-heading text-sm font-semibold">{moment(day.date).format("ddd, D MMM")}</h3>
             {day.date===today&&<span className="rounded-full bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary">Today</span>}
           </div>
           <div className="mt-3 space-y-3">
           {!day.sessions.length ? <p className="text-sm text-muted-foreground">No session scheduled</p> :
             day.sessions.map(s=><div key={s.id} className="border-t border-border pt-3 first:border-t-0 first:pt-0">
               {isRest(s)?<div className="space-y-1">
                 <p className="text-sm font-medium">Planned rest</p>
                 <p className="text-xs text-muted-foreground">Rest is explicitly scheduled in your plan.</p>
               </div>:<div className={injury.level==="hold"&&running(s)?"space-y-2 opacity-75":"space-y-2"}>
                 <div className="flex flex-wrap items-center gap-2">
                   <p className="text-sm font-semibold capitalize">{sportLabel(s.sport||"other")}</p>
                   {injury.level==="hold"&&running(s)&&<span className="rounded bg-danger/10 px-1.5 py-0.5 text-[10px] text-danger">Coach hold</span>}
                 </div>
                 <p className="text-xs text-muted-foreground">
                   {Number.isFinite(s.prescribed_duration_minutes)&&s.prescribed_duration_minutes>=0?`${s.prescribed_duration_minutes} min`:"Duration not specified"}
                   {s.prescribed_intensity_zone?` · ${s.prescribed_intensity_zone}`:""}
                 </p>
                 {injury.level==="hold"&&running(s)&&<p className="text-xs text-danger">Running restricted. Review with your coach before training.</p>}
                 {["completed","partial","excess"].includes(s.status)&&<div className="rounded-md bg-muted/30 p-2 text-xs">
                  {Number.isFinite(actualBySession[s.id])?<p>Recorded duration: <strong>{Math.round(actualBySession[s.id]*10)/10} min</strong>{Number.isFinite(s.prescribed_duration_minutes)&&s.prescribed_duration_minutes>0?` / ${s.prescribed_duration_minutes} min planned`:""}</p>:<p className="text-muted-foreground">Recorded duration unavailable or linked workout not uniquely verified.</p>}
                 </div>}
                 <SavedPrescription session={s} restricted={injury.level==="hold"&&running(s)}/>

               </div>}
               <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                 <span className="text-[11px] font-medium text-muted-foreground">{STATUS[s.status]||"Scheduled"}</span>
                 {workoutBySession[s.id]&&<Link className="inline-flex min-h-9 items-center text-xs font-medium text-primary hover:underline"
                  to={`/workouts/${encodeURIComponent(workoutBySession[s.id])}`}>View workout</Link>}
               </div>
               {!isRest(s)&&!injury.loading&&!injury.unavailable&&!(injury.level==="hold"&&running(s))&&<FeatureGate feature="structured_export" plan={plan} compact>
                 <Button size="sm" variant="outline" onClick={()=>downloadWorkoutFile(s)}
                  className="mt-2 min-h-9 w-full gap-1.5">
                   <Download className="h-3.5 w-3.5" aria-hidden="true"/> Export session
                 </Button>
               </FeatureGate>}
             </div>)}
           </div>
         </section>)}
       </div>
       <p className="text-xs leading-relaxed text-muted-foreground">A day without a saved session is not necessarily a prescribed rest day. Your plan remains unchanged after missed or modified workouts; proposed changes require your review.</p>
     </>}
  </div>;
}

function SavedPrescription({session,restricted}){
 const steps=presentSavedSteps(session);
 const targets=presentSavedTargets(session);
 return <details className="rounded-md border border-border p-2.5">
  <summary className="cursor-pointer text-xs font-semibold">Session instructions</summary>
  <div className="mt-3 space-y-3 text-xs">
   {restricted&&<p className="font-medium text-danger">Historical prescription only. Running remains restricted.</p>}
   {targets.length>0&&<dl className="grid grid-cols-2 gap-2">
    {targets.map(t=><div key={t.label}><dt className="text-muted-foreground">{t.label}</dt><dd className="font-semibold">{t.value}</dd></div>)}
   </dl>}
   {steps.state==="available"?<ol className="space-y-2">
    {steps.steps.map(step=><li key={step.key} className="border-l-2 border-border pl-2">
     <div className="flex flex-wrap justify-between gap-1"><strong>{step.name}</strong><span>{step.duration}</span></div>
     {step.description&&<p className="break-words text-muted-foreground">{step.description}</p>}
     {step.targets.map(t=><p key={t.label} className="text-muted-foreground">{t.label}: {t.value}</p>)}
    </li>)}
   </ol>:<p className="text-muted-foreground">{steps.state==="unavailable"?"Saved steps could not be verified.":"No individual steps were saved for this session."}</p>}
   {session.rationale_text&&<div><strong>Purpose</strong><p className="break-words text-muted-foreground">{session.rationale_text}</p></div>}
  </div>
 </details>;
}
