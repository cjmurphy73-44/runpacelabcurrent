import React from "react";
import {Link} from "react-router-dom";
import {RefreshCw,ShieldCheck,AlertTriangle} from "lucide-react";
import {Button} from "@/components/ui/button";
import {useAthleteEvidence} from "@/hooks/useAthleteEvidence";
import TrainingProgressSummary from "@/components/dashboard/TrainingProgressSummary";

export default function AnalyticsOverview({athlete}){
 const query=useAthleteEvidence(athlete?.id);
 return <section aria-labelledby="analytics-overview-title" className="space-y-4">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div><h2 id="analytics-overview-title" className="font-heading text-lg font-semibold">Your recorded progression</h2>
    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">Start with your actual activity. Explore the science only when the recordings support it.</p>
   </div>
   <Button size="sm" variant="outline" className="min-h-10" disabled={query.isFetching}
    onClick={()=>void query.refetch()}><RefreshCw className="mr-1 h-3.5 w-3.5"/> Refresh</Button>
  </div>
  {query.isPending?<p role="status" className="text-sm text-muted-foreground">Checking your verified training history…</p>:
   query.isError?<div role="status" className="space-y-2 rounded-lg border border-border bg-secondary/20 p-4">
    <p className="text-sm font-medium">Progression could not be verified</p>
    <p className="text-xs leading-relaxed text-muted-foreground">Your workouts are still available. No training trend is inferred while the evidence service is unavailable.</p>
    <Link to="/workouts" className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline">Browse saved workouts</Link>
   </div>:<>
    <TrainingProgressSummary evidence={query.data}/>
    {(query.data.historyIncomplete||query.data.sourceQuality!=="metadata_only")&&
      <div role="status" className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-3 text-xs text-muted-foreground">
       <AlertTriangle className="h-4 w-4 shrink-0 text-warning"/>
       Some recording identities or history are incomplete. Sport-specific progress should not be treated as a verified physiological improvement.
      </div>}
    <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true"/>
      Athlete-owned observations only. Missing workouts are not assumed to be rest. Private health journals are excluded from this view.
    </p>
   </>}
 </section>;
}
