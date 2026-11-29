import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, BarChart3, ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useServices } from "@/services/providers/ServiceContext";
import { useAuth } from "@/lib/AuthContext";
import { interpretAthleteEvidence } from "@/lib/athleteEvidenceDisplay";

const formatMinutes = n => `${Math.round(n).toLocaleString()} min`;
export default function AthleteEvidencePanel({ athlete }) {
  const { functionGateway } = useServices();
  const { user } = useAuth();
  const [expanded, setExpanded] = useState(false);
  const {data,error,isFetching,refetch} = useQuery({
    queryKey:["athlete-understanding-readonly-v5",user?.id,athlete?.id],
    enabled: Boolean(user?.id && athlete?.id),
    retry:false,
    staleTime:5*60*1000,
    queryFn:async()=>{
      // No athlete health records, activity IDs or coach messages leave the browser.
      // The server resolves the authenticated owner and returns aggregate evidence.
      const response=await functionGateway.invoke("athleteUnderstanding",{});
      const result=interpretAthleteEvidence(response?.data ?? response);
      if(result.state!=="available") throw new Error("Evidence unavailable");
      return result;
    },
  });
  return (
    <Card data-testid="athlete-evidence-panel">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base font-heading">
            <BarChart3 className="h-4 w-4 text-primary" aria-hidden="true"/>
            Your recorded training
          </CardTitle>
          <p className="text-xs text-muted-foreground">Eight weeks of saved running sessions. Observations, not fitness predictions.</p>
        </div>
        <Button type="button" size="icon" variant="outline" className="min-h-11 min-w-11 shrink-0"
          aria-label="Refresh recorded training evidence" onClick={()=>void refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching?"animate-spin":""}`} aria-hidden="true"/>
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {!data && isFetching ? (
          <p role="status" className="text-sm text-muted-foreground">Checking recorded history and source quality…</p>
        ) : error || !data ? (
          <div role="status" className="space-y-2">
            <p className="text-sm text-muted-foreground">Verified training history is unavailable. No trend or recovery assessment has been inferred.</p>
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={()=>void refetch()} disabled={isFetching}>Retry evidence check</Button>
          </div>
        ) : (
          <>
            <div aria-label="Recorded running minutes by week" className="grid grid-cols-8 gap-2 items-end min-h-36" role="img">
              {data.weeks.map(w=>(
                <div key={w.age} className="flex min-w-0 flex-col items-center gap-1 justify-end h-36">
                  <span className="text-[10px] tabular-nums text-muted-foreground">{Math.round(w.minutes)}</span>
                  <div className="flex-1 flex w-full items-end justify-center">
                    <div className="w-full max-w-10 rounded-t-sm bg-primary/70" style={{height:`${Math.max(w.minutes>0?4:0,100*w.minutes/data.maxMinutes)}%`}}
                      title={`${w.age===0?"Current seven days":`${w.age} weeks ago`}: ${formatMinutes(w.minutes)} saved across ${w.days} day(s)`}/>
                  </div>
                  <span className="text-[10px] text-muted-foreground">-{w.age}w</span>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Each bar shows saved running minutes in a seven-day bucket. Week 0 includes today. A zero does not prove rest.</p>
            {data.sports.length > 0 && <section aria-label="Recorded multi-sport coverage" className="space-y-2 border-t pt-3">
              <h3 className="text-sm font-semibold">Recorded sport coverage · past 28 days</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {data.sports.map(sport=><div key={sport.sport} className="rounded-md border px-3 py-2 flex items-center justify-between gap-3 text-xs">
                  <span className="capitalize">{sport.sport.replace(/_/g," ")}</span>
                  <span className="tabular-nums text-muted-foreground">{formatMinutes(sport.minutes)} · {sport.sessions} sessions</span>
                </div>)}
              </div>
              <p className="text-xs text-muted-foreground">Saved sessions only; not proof of complete provider history or training balance.</p>
            </section>}
            {data.volumeChange!==null ? (
              <p className="text-sm">Recorded running volume: <strong>{data.volumeChange>0?"+":""}{data.volumeChange.toFixed(1)}%</strong> across the two observed four-week periods. This does not establish fitness change.</p>
            ) : <p className="text-sm text-muted-foreground">Not enough trustworthy history for a four-week comparison. No fitness trend inferred.</p>}
            {(data.sourceQuality!=="metadata_only" || data.historyIncomplete || data.context!=="not_confirmed") && (
              <div role="status" className="flex gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-muted-foreground" aria-hidden="true"/>
                <p>
                  {data.sourceQuality==="conflict" ? "Some recordings have conflicting source identities. Comparisons may be withheld until reconciled. "
                  : data.sourceQuality==="incomplete" ? "Some workouts lack verified source identities. "
                  : ""}
                  {data.historyIncomplete ? "Saved workout history may be incomplete. " : ""}
                  {data.context==="restriction_mentioned" ? "A possible training restriction was mentioned; its current status is not verified. "
                  : data.context==="unknown" ? "Coaching restriction context is unavailable. " : ""}
                  No automatic plan or return-to-training decision is made.
                </p>
              </div>
            )}
            <button type="button" className="min-h-11 w-full rounded-md border px-3 text-sm flex items-center justify-between"
              aria-expanded={expanded} aria-controls="athlete-evidence-details"
              onClick={()=>setExpanded(v=>!v)}>
              <span>{expanded?"Hide source and uncertainty details":"Show source and uncertainty details"}</span>
              {expanded?<ChevronUp className="h-4 w-4" aria-hidden="true"/>:<ChevronDown className="h-4 w-4" aria-hidden="true"/>}
            </button>
            {expanded && <div id="athlete-evidence-details" className="space-y-2 text-xs text-muted-foreground">
              <p>Sources: {data.streamCount??"Unknown"} sessions report sufficient HR stream coverage; {data.summaryCount??"Unknown"} use estimated summary load. These are metadata reports, not independently verified durable files.</p>
              {data.notes.map(note=><p key={note} className="flex gap-2"><Activity className="h-3 w-3 mt-0.5 shrink-0" aria-hidden="true"/>{note}</p>)}
            </div>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
