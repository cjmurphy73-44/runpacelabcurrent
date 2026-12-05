import React from "react";
import {Link} from "react-router-dom";
import moment from "moment";
import {CalendarDays,ChevronRight} from "lucide-react";
import {summarizeScheduleWeek} from "@/lib/weeklySchedulePresentation";
import {sportLabel} from "@/lib/sportCatalog";
import {presentSessionTitle} from "@/lib/sessionPrescriptionPresentation";
const stateLabel={planned_rest:"Rest",not_scheduled:"Not scheduled",
 all_resolved:"Resolved",partially_resolved:"Partly resolved",scheduled:"Planned"};
export default function HomeTrainingWeek({schedule}){
 const today=moment().format("YYYY-MM-DD");
 const dates=Array.from({length:7},(_,i)=>moment(today).add(i,"days").format("YYYY-MM-DD"));
 const view=summarizeScheduleWeek(schedule,dates);
 const upcoming=view.state==="available"?view.days.flatMap(d=>d.sessions
  .filter(s=>!["completed","partial","excess","skipped"].includes(s.status))
  .map(s=>({...s,date:d.date}))).slice(0,3):[];
 return <section aria-labelledby="home-week-title" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-2">
    <div><h2 id="home-week-title" className="flex items-center gap-2 font-heading text-base font-semibold">
      <CalendarDays className="h-4 w-4 text-primary" aria-hidden="true"/> Coming up
     </h2><p className="mt-1 text-xs text-muted-foreground">Your next seven days from the saved plan</p></div>
    <Link to="/calendar" className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-primary hover:underline">
      Full calendar <ChevronRight className="h-3.5 w-3.5" aria-hidden="true"/>
    </Link>
   </div>
   {view.state==="unavailable"?<p role="status" className="text-sm text-muted-foreground">Your saved training week could not be verified. Open Calendar to check.</p>:
    view.state==="no_plan"?<div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">No active training plan yet.</p>
      <Link to="/plan" className="text-sm font-medium text-primary hover:underline">Review training plans</Link>
    </div>:<>
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
       <div className="grid min-w-[490px] grid-cols-7 gap-2" aria-label="Next seven days of planned training">
        {view.days.map((day,i)=><Link key={day.date} to={`/calendar?date=${encodeURIComponent(day.date)}`}
          aria-label={`${moment(day.date).format("dddd D MMMM")}: ${day.sessions.length?day.sessions.map(s=>sportLabel(s.sport||"other")).join(", "):stateLabel[day.state]}`}
          className={`flex min-h-20 min-w-0 flex-col items-center rounded-lg border p-2 text-center transition-colors focus-visible:ring-2 focus-visible:ring-ring ${i===0?"border-primary/60 bg-primary/5":"border-border bg-secondary/20 hover:border-primary/50"}`}>
          <span className="text-[11px] text-muted-foreground">{moment(day.date).format("ddd")}</span>
          <strong className="mt-1 text-sm tabular-nums">{moment(day.date).format("D")}</strong>
          <span className={`mt-1 h-1.5 w-1.5 rounded-full ${day.state==="all_resolved"?"bg-success":day.state==="planned_rest"?"bg-muted-foreground/50":day.sessions.length?"bg-primary":"bg-border"}`} aria-hidden="true"/>
          <span className="mt-1 whitespace-nowrap text-[10px] text-muted-foreground">{day.sessions.length?`${day.sessions.length} session${day.sessions.length===1?"":"s"}`:"—"}</span>
        </Link>)}
       </div>
      </div>
      {upcoming.length>0&&<div role="group" className="space-y-1 border-t border-border pt-3" aria-label="Upcoming planned sessions">
       {upcoming.map(s=><Link to={`/calendar?date=${encodeURIComponent(s.date)}`} key={s.id}
         className="flex min-h-12 items-center justify-between gap-3 rounded-md px-2 py-2 text-sm hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-ring">
         <div className="min-w-0">
          <p className="font-medium">{presentSessionTitle(s)}</p>
          <p className="text-xs text-muted-foreground">{moment(s.date).format("ddd D MMM")} · {sportLabel(s.sport||"other")}</p>
         </div>
         <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          {Number.isFinite(s.prescribed_duration_minutes)&&s.prescribed_duration_minutes>=0?`${s.prescribed_duration_minutes} min`:"—"}
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true"/>
         </div>
       </Link>)}
      </div>}
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
        <span><strong className="text-foreground tabular-nums">{view.sessionCount}</strong> planned</span>
        <span><strong className="text-foreground tabular-nums">{view.resolvedCount}</strong> resolved</span>
        <span><strong className="text-foreground tabular-nums">{Math.round(view.plannedMinutes)}</strong> prescribed min</span>
      </div>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">About this schedule</summary>
        <p className="mt-1 leading-relaxed">An unscheduled day is not necessarily a prescribed rest day. Completed activity is shown separately in your workout history. The plan has not been changed.</p>
      </details>
    </>}
 </section>;
}
