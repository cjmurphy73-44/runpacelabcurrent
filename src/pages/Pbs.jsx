import React,{useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Link} from "react-router-dom";
import {Card,CardContent,CardHeader,CardTitle,CardDescription} from "@/components/ui/card";
import {Button} from "@/components/ui/button";
import {base44} from "@/api/base44Client";
import {useAthlete} from "@/hooks/useAthlete";
import PageShell from "@/components/layout/PageShell";
import DistancePBGrid from "@/components/dashboard/DistancePBGrid";
import PeakOutputsGrid from "@/components/dashboard/PeakOutputsGrid";
import CollapsibleSection from "@/components/ui/CollapsibleSection";
import {Trophy,RefreshCw,Upload,Info} from "lucide-react";

export default function Pbs(){
 const {athlete,accountId,loading,error,refetch}=useAthlete();
 const [sport,setSport]=useState("running");
 const history=useQuery({
  queryKey:["personal-record-history-v2",accountId,athlete?.id],
  queryFn:async()=>{
    const { data } = await base44.functions.invoke("personalRecords", { athlete_id: athlete.id });
    if (!data?.bySport || !data?.peaks || !Number.isInteger(data.rowsChecked)) {
      throw new Error("Saved record history could not be verified");
    }
    return data;
  },
  enabled:Boolean(athlete?.id&&accountId),retry:false,staleTime:3*60*1000,
 });
 const result = history.data;
 const best = result?.bySport?.[sport]?.best ?? {};
 const seasonal = result?.bySport?.[sport]?.seasonal ?? {};
 const peaks = result?.peaks ?? { power: {}, pace: {} };
 const recordCount=Object.values(best).filter(Boolean).length;
 return <PageShell maxWidth="max-w-5xl" title="Personal Records"
   description="Best observed sessions and recording-backed efforts, with clear evidence limits.">
  <div className="space-y-5">
   <div className="flex flex-wrap items-center justify-between gap-3">
    <p className="text-sm leading-relaxed text-muted-foreground">A record shown here is a best result among the saved sessions we could verify for this view, not a certified race result or necessarily your lifetime best.</p>
    <Button type="button" variant="outline" size="sm" disabled={history.isFetching||loading}
      onClick={()=>void history.refetch()} className="min-h-10 gap-1.5">
      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true"/> Refresh
    </Button>
   </div>
   {loading?<p role="status" className="py-10 text-sm text-muted-foreground">Loading athlete profile…</p>:
    error?<div role="status" className="space-y-3 rounded-lg border p-4">
      <p>Could not verify your profile. No records are being shown.</p>
      <Button size="sm" onClick={()=>void refetch()}>Retry profile</Button>
    </div>:
    !athlete?<div className="rounded-lg border p-4 space-y-2">
      <p className="text-sm">Set up your athlete profile before viewing records.</p>
      <Link to="/app" className="text-sm font-semibold text-primary hover:underline">Go to Dashboard</Link>
    </div>:
    history.isPending?<p role="status" className="py-10 text-sm text-muted-foreground">Checking your saved workouts…</p>:
    history.isError?<div role="status" className="space-y-3 rounded-lg border p-4">
      <p className="text-sm">Your record history could not be verified. No bests have been inferred.</p>
      <Button variant="outline" size="sm" onClick={()=>void history.refetch()}>Try again</Button>
    </div>:<>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/20 p-3">
       <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
        <span><strong className="text-foreground tabular-nums">{result?.rowsChecked ?? 0}</strong> saved workouts checked</span>
        <span><strong className="text-foreground tabular-nums">{recordCount}</strong> observed distance records for {sport}</span>
        <span><strong className="text-foreground tabular-nums">{result?.detailedCount ?? 0} of {result?.detailCandidates ?? 0}</strong> selected recordings readable</span>
       </div>
       {result?.summaryComplete === false && <span role="status" className="text-xs font-medium text-warning">
         {result.changedDuringScan > 0 ? "Some workouts changed during this scan. Refresh to check them again."
           : "History exceeds the scan limit. Some saved workouts may be missing."}
       </span>}
      </div>
      {history.data?.detailedUnavailable&&<p role="status" className="text-xs leading-relaxed text-muted-foreground">Detailed telemetry could not be verified. Whole-session bests remain available, but no unverified split or power peaks are inferred.</p>}
      {result?.rowsChecked===0?<div className="rounded-lg border p-5 space-y-3">
       <p className="text-sm text-muted-foreground">No saved workouts yet. Import a file or log a session to start tracking recorded bests.</p>
       <Button asChild variant="outline"><Link to="/import" className="gap-2"><Upload className="h-4 w-4"/> Import workout</Link></Button>
      </div>:<Card>
       <CardHeader className="space-y-2">
        <CardTitle className="flex items-center gap-2 font-heading text-lg">
         <Trophy className="h-5 w-5 text-primary"/> Recorded distance bests
        </CardTitle>
        <CardDescription>Whole-session bests use checked workout summaries. Split and sustained-effort checks use a bounded set of recent recordings across sports.</CardDescription>
       </CardHeader>
       <CardContent className="space-y-5">
        <div role="group" aria-label="Choose record sport" className="flex flex-wrap gap-2">
         {[["running","Running"],["cycling","Cycling"],["swimming","Swimming"]].map(([key,label])=>
           <Button type="button" key={key} variant={sport===key?"default":"outline"} size="sm"
             className="min-h-11" aria-pressed={sport===key} onClick={()=>setSport(key)}>{label}</Button>)}
        </div>
        <DistancePBGrid allTimePBs={best} seasonPBs={seasonal} sport={sport} />
        <div className="flex items-start gap-2 rounded-lg bg-secondary/35 p-3 text-xs leading-relaxed text-muted-foreground">
         <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true"/>
         Distance bests depend on saved measurements. Whole-session matches may include GPS error; partial recording and sparse telemetry are not used to manufacture split times. Cycling performance depends heavily on route and conditions.
        </div>
        <CollapsibleSection title="Peak sustained efforts" subtitle="Verified timestamped segments only">
         <PeakOutputsGrid power={peaks.power} pace={peaks.pace}/>
         <p className="text-xs leading-relaxed text-muted-foreground">Peaks are limited to the selected recordings with usable timestamps and sensor coverage. These are recorded efforts, not physiological thresholds.</p>
        </CollapsibleSection>
       </CardContent>
      </Card>}
    </>}
  </div>
 </PageShell>;
}
