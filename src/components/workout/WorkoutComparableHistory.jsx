import React from "react";
import {useQuery} from "@tanstack/react-query";
import {Link} from "react-router-dom";
import {base44} from "@/api/base44Client";
import {loadWorkoutComparableHistory} from "@/lib/workoutComparableHistory";

function readableMetric(metric,value){
 if(!Number.isFinite(value))return "Unavailable";
 return metric==="average_power_watts"?`${Math.round(value)} W`:
  `${(value*3.6).toFixed(1)} km/h`;
}
export default function WorkoutComparableHistory({workout,accountId,readOnly=false}){
 const supported=["running","walking","cycling"].includes(workout?.sport);
 const results=useQuery({
  queryKey:["workout-comparable-history-v1",accountId,workout?.athlete_id,workout?.id],
  queryFn:()=>loadWorkoutComparableHistory(base44.entities.WorkoutSession,workout),
  enabled:Boolean(accountId&&!readOnly&&supported&&workout?.id&&workout?.athlete_id),
  staleTime:5*60*1000,retry:false,
 });
 const data=results.data;
 if(readOnly)return null;
 return <section aria-labelledby="comparable-history-title" className="rounded-xl border border-border bg-card p-4 sm:p-5 space-y-3">
   <div>
    <h2 id="comparable-history-title" className="font-heading text-base font-semibold">Similar-effort history</h2>
    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
     Compares your own sessions from the last 8 weeks at similar average heart rate and duration. Each window needs at least three independent days with verified heart-rate coverage of 80% or more, so small samples never produce a trend.
    </p>
   </div>
   {!supported?<p className="text-sm text-muted-foreground">A validated cross-session comparison is not yet available for this sport. Your session metrics remain available above.</p>:
   results.isPending?<p role="status" className="text-sm text-muted-foreground">Checking comparable recordings…</p>:
   results.isError||data?.state==="unavailable"?<div role="status" className="flex flex-wrap items-center gap-3">
    <p className="text-sm text-muted-foreground">Comparable history could not be verified. No trend has been inferred.</p>
    <button type="button" onClick={()=>void results.refetch()} className="min-h-10 rounded-md border border-border px-3 text-sm font-medium">Retry</button>
   </div>:
   data?.state==="descriptive_only"?<div className="space-y-3">
    <div className="grid grid-cols-2 gap-3">
     <div className="rounded-md bg-secondary/35 p-3">
      <p className="text-xs text-muted-foreground">Earlier recorded efforts</p>
      <p className="mt-1 font-heading text-xl font-semibold tabular-nums">{readableMetric(data.comparison.metric,data.comparison.older.median_metric)}</p>
      <p className="text-xs text-muted-foreground">{data.comparison.older.distinct_days} distinct days</p>
     </div>
     <div className="rounded-md bg-secondary/35 p-3">
      <p className="text-xs text-muted-foreground">Recent recorded efforts</p>
      <p className="mt-1 font-heading text-xl font-semibold tabular-nums">{readableMetric(data.comparison.metric,data.comparison.recent.median_metric)}</p>
      <p className="text-xs text-muted-foreground">{data.comparison.recent.distinct_days} distinct days</p>
     </div>
    </div>
    <p className="text-sm">Observed change: <strong>{data.comparison.relative_change_percent>0?"+":""}{data.comparison.relative_change_percent}%</strong> in recorded {data.comparison.metric==="average_power_watts"?"power":"speed"} across these groups.</p>
    <p className="text-xs leading-relaxed text-muted-foreground">These sessions had similar average HR and duration. Terrain, conditions, fatigue and devices were not controlled. This does not prove physiological adaptation or justify an automatic plan change.</p>
   </div>:
   <p className="text-sm text-muted-foreground">There aren't enough independent, high-coverage recordings at similar effort to compare yet. Keep training and recording normally; we won't invent a trend.</p>}
   <Link to="/workouts" className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline">Browse workout history</Link>
 </section>;
}