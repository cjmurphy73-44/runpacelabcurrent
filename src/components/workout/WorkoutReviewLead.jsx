import React from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { explainWorkoutReview } from "@/lib/workoutReviewNarrative";

export default function WorkoutReviewLead({workout,verifiedOriginal=false,canRecoverRecording=false}){
 const info=explainWorkoutReview(workout,{verifiedOriginal});
 return <section aria-labelledby="workout-review-heading" className="rounded-xl border border-border bg-card p-4 sm:p-6 space-y-5">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div>
    <p className="text-xs font-semibold uppercase tracking-[0.12em] text-primary">Session overview</p>
    <h2 id="workout-review-heading" className="mt-1 font-heading text-lg font-semibold tracking-tight">What your workout shows</h2>
   </div>
   <span className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground">{info.recordingLabel}</span>
  </div>
  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
   {info.tiles.map((tile,i)=><div key={tile.label} className={`min-w-0 rounded-lg bg-secondary/35 p-3 sm:p-4 ${i===2?"col-span-2 sm:col-span-1":""}`}>
    <dt className="text-xs text-muted-foreground">{tile.label}</dt>
    <dd className="mt-1 break-words font-heading text-xl font-semibold tabular-nums sm:text-2xl">{tile.value}</dd>
    {tile.note&&<p className="sr-only">{tile.note}</p>}
   </div>)}
  </dl>
  <div className="space-y-2 border-t border-border pt-4">
   <div className="flex items-center gap-2">
    <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true"/>
    <h3 className="text-sm font-semibold">A useful starting point</h3>
   </div>
   <p className="text-sm leading-relaxed text-muted-foreground">{info.observation}</p>
   <p className="text-xs leading-relaxed text-muted-foreground">{info.loadStatement}</p>
  </div>
  <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
   <a href="#recording" className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-primary hover:underline">
    {canRecoverRecording ? "Recover recording" : "Review recording"} <ArrowRight className="h-4 w-4" aria-hidden="true"/>
   </a>
   <a href="#coach-insight" className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium hover:underline">
    Coach interpretation <ArrowRight className="h-4 w-4" aria-hidden="true"/>
   </a>
   <Link to="/calendar" className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium hover:underline">
    Training calendar
   </Link>
  </div>
 </section>;
}
