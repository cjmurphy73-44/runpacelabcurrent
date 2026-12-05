import React from "react";
import {Link} from "react-router-dom";
import {ArrowRight,ChartNoAxesCombined} from "lucide-react";
import {summarizeAthleteProgress} from "@/lib/trainingProgressSummary";

export default function TrainingProgressSummary({evidence}){
 const info=summarizeAthleteProgress(evidence);
 if(info.state!=="available")return null;
 const comparison=info.volumeComparison;
 return <section aria-labelledby="training-progress-title" aria-label="Observed training over the last 28 days" className="space-y-3 rounded-lg border border-border bg-secondary/15 p-3 sm:p-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
     <h3 id="training-progress-title" className="flex items-center gap-2 font-heading text-sm font-semibold">
       <ChartNoAxesCombined className="h-4 w-4 text-primary" aria-hidden="true"/> Your last four weeks
     </h3>
     <span className="text-[11px] text-muted-foreground">Saved workouts only</span>
   </div>
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Four-week recorded training snapshot">
     <div className="min-w-0 rounded-md bg-card p-2.5">
       <p className="text-[11px] text-muted-foreground">Recorded time</p>
       <p className="mt-1 font-heading text-xl font-semibold tabular-nums">{info.minutes.toLocaleString()} <span className="text-xs font-normal text-muted-foreground">min</span></p>
     </div>
     <div className="min-w-0 rounded-md bg-card p-2.5">
       <p className="text-[11px] text-muted-foreground">Sessions</p>
       <p className="mt-1 font-heading text-xl font-semibold tabular-nums">{info.sessions}</p>
     </div>
     <div className="min-w-0 rounded-md bg-card p-2.5">
       <p className="text-[11px] text-muted-foreground">Recorded days</p>
       <p className="mt-1 font-heading text-xl font-semibold tabular-nums">{info.recordedDays}</p>
     </div>
     <div className="min-w-0 rounded-md bg-card p-2.5">
       <p className="text-[11px] text-muted-foreground">Weeks active</p>
       <p className="mt-1 font-heading text-xl font-semibold tabular-nums">{info.recordedWeeks}<span className="text-xs font-normal text-muted-foreground"> / 4</span></p>
     </div>
   </div>
   <div className="space-y-1">
     <p className="text-xs font-semibold">Training by sport</p>
     {info.sports.length?
       <div className="flex flex-wrap gap-1.5">{info.sports.map(row=>(
         <span key={row.sport} className="rounded-full border border-border bg-card px-2.5 py-1 text-xs">
          {row.label} <strong className="font-semibold tabular-nums">{row.minutes} min</strong>
         </span>
       ))}</div>:
       <p className="text-xs text-muted-foreground">No workouts were saved in these weeks. This does not establish rest.</p>}
   </div>
   <div className="space-y-1 border-t border-border pt-3">
     <p className="text-xs font-semibold">Compared with the previous four weeks</p>
     {comparison.state==="descriptive"?<p className="text-sm">
       <strong className="tabular-nums">{comparison.changePercent>0?"+":""}{comparison.changePercent}%</strong>
       <span className="text-muted-foreground"> recorded training time ({comparison.priorMinutes} → {comparison.recentMinutes} min)</span>
     </p>:
     <p className="text-xs leading-relaxed text-muted-foreground">{comparison.reason} We haven't inferred a training-volume trend.</p>}
     <p className="text-[11px] leading-relaxed text-muted-foreground">Training volume and consistency describe saved activity, not fitness, readiness or a recommended workload.</p>
   </div>
   {info.matched.length>0&&<details className="border-t border-border pt-2">
     <summary className="min-h-9 cursor-pointer text-xs font-semibold">Comparable recorded efforts</summary>
     <div className="mt-2 space-y-2">{info.matched.map(row=>(
       <div className="rounded-md bg-card p-2.5" key={row.sport}>
         <p className="text-xs font-semibold">{row.label}</p>
         <p className="mt-1 text-sm tabular-nums">{row.older} → {row.recent} {row.unit}</p>
         <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{row.description}. Conditions and device differences may affect comparisons.</p>
       </div>
     ))}</div>
   </details>}
   <Link to="/workouts" className="inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-primary hover:underline">
     Explore your workouts <ArrowRight className="h-3.5 w-3.5" aria-hidden="true"/>
   </Link>
 </section>;
}
