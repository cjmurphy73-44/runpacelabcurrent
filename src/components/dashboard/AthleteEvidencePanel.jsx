import React, { useState } from "react";
import {Link} from "react-router-dom";
import { Activity, AlertTriangle, BarChart3, ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAthleteEvidence } from "@/hooks/useAthleteEvidence";
import { summarizeVisibleWorkouts } from "@/lib/visibleWorkoutFallback";
import { describeRecordedTraining } from "@/lib/recordedTrainingExplanation";
import TrainingProgressSummary from "@/components/dashboard/TrainingProgressSummary";

const formatMinutes = n => `${Math.round(n).toLocaleString()} min`;
export default function AthleteEvidencePanel({ athlete, savedWorkouts = [] }) {
  const [expanded, setExpanded] = useState(false);
  const [selectedSport, setSelectedSport] = useState("all");
  const {data,error,isFetching,refetch} = useAthleteEvidence(athlete?.id);
  const fallback = (error || !data) && !isFetching
    ? summarizeVisibleWorkouts(savedWorkouts, athlete?.id) : null;
  const multisport = data?.multisportTimeline;
  const explanation = data ? describeRecordedTraining(data) : null;
  const group = multisport ? selectedSport : "running";
  const displayedWeeks = multisport
    ? multisport.weeks.map(week=>({
      age:week.age,minutes:week[group].minutes,
      days:week[group].days,sessions:week[group].sessions,
    }))
    : data?.weeks || [];
  const chartMax = Math.max(1,...displayedWeeks.map(week=>week.minutes));
  // Parsed weeks are chronological (oldest first). Use explicit age, never
  // slice position, for the athlete-facing most-recent 28-day summary.
  return (
    <Card data-testid="athlete-evidence-panel">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base font-heading">
            <BarChart3 className="h-4 w-4 text-primary" aria-hidden="true"/>
            Your recorded training
          </CardTitle>
          <p className="text-xs text-muted-foreground">{data ? "See your sessions and training patterns." : "A view of the workouts you’ve recorded."}</p>
        </div>
        <Button type="button" size="icon" variant="outline" className="min-h-11 min-w-11 shrink-0"
          aria-label="Refresh recorded training evidence" onClick={()=>void refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching?"animate-spin":""}`} aria-hidden="true"/>
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {!data && isFetching ? (
          <p role="status" className="text-sm text-muted-foreground">Bringing your training history together…</p>
        ) : error || !data ? (
          <div role="status" className="space-y-4">
            {fallback ? (
              <section aria-label="Limited saved workout history" className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:gap-3">
                  <div className="rounded-md bg-muted/40 px-4 py-3">
                    <p className="text-xs text-muted-foreground">Saved sessions</p>
                    <p className="text-2xl font-semibold tabular-nums">{fallback.sessions}</p>
                  </div>
                  <div className="rounded-md bg-muted/40 px-4 py-3">
                    <p className="text-xs text-muted-foreground">Recorded time</p>
                    <p className="text-2xl font-semibold tabular-nums">{fallback.minutes.toLocaleString()} <span className="text-sm font-normal">min</span></p>
                  </div>
                  <p className="col-span-2 text-xs text-muted-foreground">{fallback.sports.length} sports represented in the saved workouts loaded here.</p>
                </div>
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer font-medium">Sport breakdown and data coverage</summary>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {fallback.sports.map(s=>(
                      <span key={s.sport} className="rounded-md border px-2 py-1 text-xs capitalize">
                        {s.sport.replace(/_/g," ")} · {s.minutes} min
                      </span>
                    ))}
                  </div>
                  <p className="mt-2">Based on workouts loaded on this page, not a complete verified history.
                    {fallback.truncated ? " The page is limited to the latest 60 workouts." : ""}
                    {" "}Unrecorded days are not necessarily rest days.</p>
                </details>
              </section>
            ) : <p className="text-sm text-muted-foreground">No saved workouts are available for this view yet.</p>}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <div className="space-y-1">
                <p className="text-sm font-medium">Deeper insights couldn’t load</p>
                <p className="text-xs leading-relaxed text-muted-foreground">You can still explore your recorded sessions. We’re keeping unverified trends out of this view.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={()=>void refetch()} disabled={isFetching}>Try again</Button>
                <Button asChild type="button" variant="ghost" size="sm" className="min-h-10">
                  <Link to="/workouts">View workouts</Link>
                </Button>
              </div>
            </div>
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">Why aren’t my insights showing?</summary>
              <p className="mt-2">Verified training history is unavailable. No trend or recovery assessment has been inferred.</p>
              {error?.message && <p className="mt-1">{error.message}</p>}
              <p className="mt-1">Workout totals above are a limited saved-workout view, not independently verified training evidence. No readiness, fitness or training-clearance conclusion is inferred.</p>
            </details>
          </div>
        ) : (
          <>
            {multisport && <TrainingProgressSummary evidence={data}/>}
            {explanation?.state==="available" && (
              <section aria-label="What your recorded training shows" className="space-y-3">
                <h3 className="text-sm font-semibold">Your training picture</h3>
                {explanation.notes.slice(0,1).map(item=>(
                  <div className="space-y-1" key={item.kind}>
                    <p className="text-sm font-medium">{item.title}</p>
                    <p className="text-xs leading-relaxed text-muted-foreground">{item.description}</p>
                  </div>
                ))}
                {explanation.notes.slice(1).filter(item=>item.kind==="volume_comparison").map(item=>(
                  <p key={item.kind} className="text-xs leading-relaxed text-muted-foreground">{item.description}</p>
                ))}
                {explanation.notes.some(item=>item.kind==="quality"||item.kind==="missing_recent")&&
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border border-warning/30 bg-warning/5 px-3 py-2">
                    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true"/>
                      More recording evidence is needed for reliable comparisons.
                    </span>
                    <Link to="/import" className="inline-flex min-h-9 items-center text-xs font-medium text-primary hover:underline">
                      Check imports
                    </Link>
                  </div>}
              </section>
            )}
            <details className="space-y-3 rounded-lg border border-border p-3 sm:p-4">
              <summary className="cursor-pointer text-sm font-semibold">Explore eight-week training history</summary>
              <div className="mt-3 space-y-3">
            {multisport && (
              <div role="group" aria-label="Filter training history by sport" className="flex flex-wrap gap-2">
                {[
                  ["all","All sports"],["running","Running"],["cycling","Cycling"],
                  ["swimming","Swimming"],["other","Other"],
                ].map(([key,label])=>(
                  <Button key={key} type="button" size="sm"
                    variant={selectedSport===key?"default":"outline"}
                    aria-pressed={selectedSport===key}
                    onClick={()=>setSelectedSport(key)}>{label}</Button>
                ))}
              </div>
            )}
            <div aria-label={`Recorded ${group==="all"?"all-sport":group} training minutes by week`}
              className="grid grid-cols-8 gap-2 items-end min-h-36" role="img">
              {displayedWeeks.map(w=> (
                <div key={w.age} className="flex min-w-0 flex-col items-center gap-1 justify-end h-36">
                  <span className="text-[10px] tabular-nums text-muted-foreground">{Math.round(w.minutes)}</span>
                  <div className="flex-1 flex w-full items-end justify-center">
                    <div className="w-full max-w-10 rounded-t-sm bg-primary/70" style={{height:`${Math.max(w.minutes>0?4:0,100*w.minutes/chartMax)}%`}}
                      title={`${w.age===0?"Current seven days":`${w.age} weeks ago`}: ${formatMinutes(w.minutes)} saved across ${w.days} day(s)`}/>
                  </div>
                  <span className="text-[10px] text-muted-foreground">-{w.age}w</span>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Each bar shows saved {group==="all"?"training":group} minutes in a seven-day bucket.
              Week 0 includes today. A zero does not prove rest.
            </p>
            {multisport && (
              <details className="rounded-md border p-3 text-sm">
                <summary className="cursor-pointer font-medium">Accessible weekly training data</summary>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <caption className="text-left text-muted-foreground mb-2">
                      Saved {group==="all"?"all-sport":group} sessions; days without workouts are unobserved.
                    </caption>
                    <thead><tr>
                      <th scope="col" className="py-1 pr-2">Week</th>
                      <th scope="col" className="py-1 pr-2">Minutes</th>
                      <th scope="col" className="py-1 pr-2">Sessions</th>
                      <th scope="col" className="py-1">Recorded days</th>
                    </tr></thead>
                    <tbody>{displayedWeeks.map(w=><tr key={w.age}>
                      <th scope="row" className="py-1 pr-2">{w.age===0?"Current":`${w.age} ago`}</th>
                      <td className="py-1 pr-2 tabular-nums">{w.minutes}</td>
                      <td className="py-1 pr-2 tabular-nums">{w.sessions}</td>
                      <td className="py-1 tabular-nums">{w.days}</td>
                    </tr>)}</tbody>
                  </table>
                </div>
              </details>
            )}
            {multisport?.exclusions?.colliding_recordings>0 && (
              <p role="status" className="text-xs text-muted-foreground">
                {multisport.exclusions.colliding_recordings} sessions with conflicting recording identities
                were excluded to avoid double-counting.
              </p>
            )}
              </div>
            </details>
            {(data.sports.length > 0 || data.loadBreakdown) && <details className="rounded-lg border p-3 text-sm">
              <summary className="cursor-pointer font-medium">Sport breakdown and load sources</summary>
              <div className="mt-3 space-y-4">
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
            {data.loadBreakdown && (
              <section aria-label="Recorded training-load provenance" className="space-y-2 border-t pt-3">
                <h3 className="text-sm font-semibold">Recorded training load · past 28 days</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[["trimp","TRIMP"],["tss","TSS"]].map(([key,label])=>{
                    const unit=data.loadBreakdown.units[key];
                    return <div key={key} className="rounded-md border p-3 space-y-1">
                      <p className="text-xs font-medium text-muted-foreground">{label}</p>
                      <p className="text-lg tabular-nums font-semibold">{unit.sessions?unit.total.toFixed(1):"No saved load"}</p>
                      <p className="text-xs text-muted-foreground">
                        {unit.sessions} sessions · {unit.sourceReported} stream-reported ·
                        {" "}{unit.summaryEstimated} summary-estimated · {unit.unknownSource} unknown source
                      </p>
                    </div>;
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  TRIMP and TSS have different units and are never added together.
                  Source flags are reports, not complete-recording verification.
                  {data.loadBreakdown.unknownSessions>0
                    ? ` ${data.loadBreakdown.unknownSessions} sessions have no usable saved load.` : ""}
                  {" "}These totals do not establish readiness or fitness.
                </p>
              </section>
            )}
              </div>
            </details>}
            {data.volumeChange!==null ? (
              <p className="text-sm">Recorded running volume: <strong>{data.volumeChange>0?"+":""}{data.volumeChange.toFixed(1)}%</strong> across the two observed four-week periods. This does not establish fitness change.</p>
            ) : <p className="text-sm text-muted-foreground">Not enough trustworthy history for a four-week comparison. No fitness trend inferred.</p>}
            {(data.coachingUnavailable || data.context==="restriction_mentioned" || data.context==="unknown") &&
              <p role="status" className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true"/>
                Coaching restriction status is not verified. This is not clearance to train or change the plan.
              </p>}
            {(data.sourceQuality!=="metadata_only" || data.historyIncomplete || data.context!=="not_confirmed" || data.recoveryUnavailable || data.coachingUnavailable) && (
              <details className="rounded-md border border-border bg-muted/20 p-3 text-xs">
               <summary className="cursor-pointer font-medium">Evidence and coaching limitations</summary>
              <div className="mt-2 flex gap-2 text-xs leading-relaxed text-muted-foreground">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-muted-foreground" aria-hidden="true"/>
                <p>
                  {data.sourceQuality==="conflict" ? "Some recordings have conflicting source identities. Comparisons may be withheld until reconciled. "
                  : data.sourceQuality==="incomplete" ? "Some workouts lack verified source identities. "
                  : ""}
                  {data.historyIncomplete ? "Saved workout history may be incomplete. " : ""}
                  {data.recoveryUnavailable ? "Recovery observations could not be verified; no recovery assessment is shown. " : ""}
                  {data.coachingUnavailable ? "Coaching restrictions could not be checked; this does not indicate clearance. " : ""}
                  {data.context==="restriction_mentioned" ? "A possible training restriction was mentioned; its current status is not verified. "
                  : data.context==="unknown" ? "Coaching restriction context is unavailable. " : ""}
                  No automatic plan or return-to-training decision is made.
                </p>
              </div>
              </details>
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
