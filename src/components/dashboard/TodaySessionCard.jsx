import React from "react";
import {Link} from "react-router-dom";
import {Button} from "@/components/ui/button";
import {Card,CardContent} from "@/components/ui/card";
import ZoneBadge from "@/components/ui/ZoneBadge";
import {ArrowRight,CalendarDays,ChevronDown,Moon} from "lucide-react";
import moment from "moment";
import {useCoachInjurySignal} from "@/hooks/useCoachInjurySignal";
import CoachHoldCard from "@/components/dashboard/CoachHoldCard";
import {useFitness} from "@/context/FitnessContext";
import {observeTodayHrv} from "@/lib/todayRecoveryEvidence";
import TodayFocusLine from "@/components/dashboard/TodayFocusLine";
import {presentSavedSteps,presentSessionTitle} from "@/lib/sessionPrescriptionPresentation";

const SESSION_STATUS={completed:"Completed",partial:"Partially completed",
 excess:"Completed above plan",skipped:"Skipped"};
const trueZone=value=>/^(?:z(?:one)?[\s_-]?[1-5])$/i.test(String(value||"").trim());
function splitPace(value){
 if(typeof value!=="string")return {primary:null,secondary:null};
 const match=value.trim().match(/^(.*?)\s*\(([^()]+)\)\s*$/);
 return match?{primary:match[1].trim(),secondary:match[2].trim()}:
  {primary:value.trim()||null,secondary:null};
}

export default function TodaySessionCard({athlete,schedule}){
 const {biometricTelemetry}=useFitness()||{};
 const injury=useCoachInjurySignal(athlete.id);
 const today=moment().format("YYYY-MM-DD");
 const todaysSessions=schedule?.sessions?.filter(item=>item.date===today)??[];
 const session=todaysSessions.find(item=>!SESSION_STATUS[item.status])??todaysSessions[0];
 const plan=schedule?.plan;
 const workoutId=session&&schedule?.workoutBySession?.[session.id];
 const status=SESSION_STATUS[session?.status];
 const sportKey=String(session?.sport||"").toLowerCase().replace(/[\s_-]/g,"");
 const isRunning=sportKey.includes("running")||sportKey.startsWith("run")||
  sportKey.includes("trailrun")||sportKey.includes("treadmill");
 const zone=session?.prescribed_intensity_zone;
 const paceZone=isRunning?plan?.pace_zones?.find(z=>z.zone===zone):null;
 const targetPace=splitPace(paceZone?.pace_range);
 const coachStatusUnknown=Boolean(injury.loading||injury.unavailable);
 const runOnHold=isRunning&&!status&&(injury.level==="hold"||coachStatusUnknown);
 const recoveryObservation=observeTodayHrv(biometricTelemetry,today);
 const plannedRest=Boolean(session&&(String(session.sport).toLowerCase()==="rest"||
   session.session_type==="rest"));
 const descriptiveZone=zone&&!trueZone(zone)?String(zone):null;
 const steps=presentSavedSteps(session);
 return <Card className="border-border shadow-sm">
  <CardContent className="space-y-3 p-4 sm:space-y-4 sm:p-5">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h2 className="font-heading text-xs font-bold uppercase tracking-[0.12em] text-primary">Today’s session</h2>
    <Link to="/calendar" className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-primary">
     Week view <ArrowRight className="h-3.5 w-3.5" aria-hidden="true"/>
    </Link>
   </div>
   <CoachHoldCard injury={injury} hideWhenNone swappedLabel={runOnHold&&!coachStatusUnknown?
      "Running is on hold. Your planned session has not been changed. Review the coach restriction before training.":
      "A running restriction is active. Check with your coach before resuming running."}/>
   {runOnHold&&coachStatusUnknown&&<p role="status" className="text-sm text-muted-foreground">
    Running restrictions could not be verified. Review your coaching status before following this session.
   </p>}
   {!schedule?<p role="status" className="text-sm text-muted-foreground">Could not verify today’s planned session.</p>:
   !plan?<div className="flex flex-wrap items-center justify-between gap-3">
    <p className="text-sm text-muted-foreground">No active training plan yet.</p>
    <Button asChild variant="outline" size="sm" className="min-h-10"><Link to="/plan">Open training plans</Link></Button>
   </div>:
   plannedRest?<div className="flex items-center gap-3 py-1">
    <Moon className="h-6 w-6 shrink-0 text-primary" aria-hidden="true"/>
    <div><p className="font-heading font-semibold">Planned rest</p>
     <p className="text-sm text-muted-foreground">Your saved plan explicitly schedules rest today.</p></div>
   </div>:
   session&&!runOnHold?<div className="space-y-3">
    <div className="min-w-0">
     <div className="flex flex-wrap items-center gap-2">
      <h3 className="font-heading text-xl font-bold capitalize tracking-tight sm:text-2xl">{session.sport}</h3>
      {trueZone(zone)&&<ZoneBadge zone={zone}/>}
      {status&&<span className="text-xs font-medium text-muted-foreground">{status}</span>}
     </div>
     {descriptiveZone&&<p className="mt-1 break-words text-sm font-medium leading-snug text-muted-foreground">{presentSessionTitle(session)}</p>}
    </div>
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-3 text-sm sm:grid-cols-3">
     <div className="min-w-0"><dt className="text-xs text-muted-foreground">Duration</dt>
       <dd className="mt-0.5 font-heading text-lg font-semibold tabular-nums">
         {Number.isFinite(session.prescribed_duration_minutes)?`${session.prescribed_duration_minutes} min`:"Not specified"}
       </dd></div>
     {targetPace.primary&&<div className="min-w-0">
       <dt className="text-xs text-muted-foreground">Target pace</dt>
       <dd className="mt-0.5 break-words font-semibold tabular-nums">{targetPace.primary}</dd>
     </div>}
     {paceZone?.hr_range&&<div className="min-w-0">
       <dt className="text-xs text-muted-foreground">Target HR</dt>
       <dd className="mt-0.5 break-words font-semibold tabular-nums">{paceZone.hr_range}</dd>
     </div>}
     {session.target_power!=null&&!isRunning&&<div className="min-w-0">
       <dt className="text-xs text-muted-foreground">Target power</dt>
       <dd className="mt-0.5 font-semibold tabular-nums">{session.target_power} W</dd>
     </div>}
    </dl>
    {steps.state==="available"&&<section aria-label="Saved session structure" className="rounded-lg border border-border bg-secondary/20 p-3 space-y-2">
      <p className="text-xs font-semibold">Session structure</p>
      <ol className="space-y-1.5">{steps.steps.map((step,i)=><li key={step.key} className="flex items-start gap-2 text-xs">
       <span className="w-4 shrink-0 font-mono tabular-nums text-muted-foreground">{i+1}.</span>
       <span className="min-w-0 flex-1"><strong>{step.name}</strong>{step.description&&<span className="block break-words text-muted-foreground">{step.description}</span>}</span>
       <span className="shrink-0 font-medium tabular-nums">{step.duration}</span>
      </li>)}</ol>
     </section>}
    {steps.state==="unavailable"&&<p className="text-xs text-muted-foreground">The saved step structure could not be verified. Check the full plan for details.</p>}
    {session.rationale_text&&<div className="space-y-1">
      <p className="text-xs font-semibold">Purpose of this session</p>
      <p className="text-xs leading-relaxed text-muted-foreground">{session.rationale_text}</p>
    </div>}
    <div className="flex flex-wrap items-center gap-3">
     {!status&&<Button asChild size="sm" className="min-h-10">
       <Link to="/plan">View session plan <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true"/></Link>
     </Button>}
     {workoutId&&<Link to={`/workouts/${encodeURIComponent(workoutId)}`}
       className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline">Review completed workout</Link>}
    </div>
    {(targetPace.secondary||(!status&&!injury.loading&&!injury.unavailable&&injury.level==="none"))&&
      <details className="group border-t border-border pt-2">
       <summary className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground">
        More session context <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true"/>
       </summary>
       {targetPace.secondary&&<p className="mt-2 text-xs text-muted-foreground">Alternative pace units: {targetPace.secondary}</p>}
       {!status&&!injury.loading&&!injury.unavailable&&injury.level==="none"&&
         <TodayFocusLine athlete={athlete} today={today}/>}
      </details>}
   </div>:
   !session?<div className="flex items-center gap-3 py-1">
     <CalendarDays className="h-6 w-6 shrink-0 text-primary" aria-hidden="true"/>
     <div><p className="font-heading font-semibold">No session scheduled</p>
       <p className="text-sm text-muted-foreground">This does not confirm a prescribed rest day.</p></div>
   </div>:null}
   {recoveryObservation.state==="descriptive_only"&&<div className="rounded-md border p-3 text-xs text-muted-foreground">
    <p className="font-medium text-foreground">Recorded recovery observation</p>
    <p>HRV {recoveryObservation.hrvMs} ms on {recoveryObservation.observedOn} ({recoveryObservation.source}),
     {" "}{recoveryObservation.percentVsRecordedBaseline>=0?"+":""}{recoveryObservation.percentVsRecordedBaseline}%
     {" "}versus {recoveryObservation.baselineDays} earlier same-source days.</p>
    <p>{recoveryObservation.message}</p>
   </div>}
   {todaysSessions.length>1&&<Link to="/calendar" className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline">
    View all {todaysSessions.length} sessions in Calendar
   </Link>}
  </CardContent>
 </Card>;
}
