import React from "react";
import {Link} from "react-router-dom";
import {ChevronRight} from "lucide-react";
import moment from "moment";
import {Card,CardContent} from "@/components/ui/card";
import {Badge} from "@/components/ui/badge";
import {workoutLoadPresentation} from "@/lib/workoutLoadPresentation";
import {sportLabel} from "@/lib/sportCatalog";
import {presentRecentWorkoutFacts} from "@/lib/recentWorkoutFacts";

export default function RecentWorkouts({workouts=[]}){
 return <Card><CardContent className="space-y-1 p-3 sm:p-4">
   {workouts.length===0?<p className="text-sm text-muted-foreground">No workouts logged yet.</p>:
    workouts.map((workout,i)=>{
      const summary=presentRecentWorkoutFacts(workout);
      const load=workoutLoadPresentation(workout);
      const date=typeof workout.date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(workout.date)?
        moment(workout.date,"YYYY-MM-DD",true).format("ddd D MMM"):"Date not available";
      return <Link key={workout.id} to={`/workouts/${encodeURIComponent(workout.id)}`}
        className="group block rounded-lg border-b border-border px-2 py-3 transition-colors last:border-0 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring sm:px-3"
        aria-label={`${sportLabel(workout.sport)} on ${date}. Review workout`}>
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="font-heading text-sm font-semibold">{sportLabel(workout.sport)}</strong>
              {i===0&&<Badge variant="secondary" className="text-[10px]">Latest</Badge>}
              <span className="text-xs text-muted-foreground">{date}</span>
            </div>
            <p className="text-sm font-medium tabular-nums">{summary.facts.join(" · ")||"Recorded details unavailable"}</p>
            {summary.rate&&<p className="text-xs text-muted-foreground" title={summary.rate.note}>
              {summary.rate.label}: <strong className="font-medium text-foreground tabular-nums">{summary.rate.value}</strong>
              <span className="sr-only">{summary.rate.note}</span>
            </p>}
            <p className="text-xs text-muted-foreground"><span className="font-medium">{load.amount}</span>
              <span> · {load.label}</span>
            </p>
          </div>
          <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true"/>
        </div>
      </Link>;
    })}
   <Link to="/workouts" className="inline-flex min-h-11 items-center gap-1 px-2 text-sm font-semibold text-primary hover:underline">
     View all workouts <ChevronRight className="h-4 w-4" aria-hidden="true"/>
   </Link>
 </CardContent></Card>;
}
