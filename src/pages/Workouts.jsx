import React, { useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateAthleteTrainingViews } from "@/lib/invalidateAthleteTrainingViews";
import { Link } from "react-router-dom";
import {Input} from "@/components/ui/input";
import {historyDateRange,mergeHistoryPages,searchLoadedWorkouts,validHistoryDay} from "@/lib/workoutHistoryUtility";
import { base44 } from "@/api/base44Client";
import { useAthlete } from "@/hooks/useAthlete";
import PageShell from "@/components/layout/PageShell";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { workoutLoadPresentation } from "@/lib/workoutLoadPresentation";
import {presentRecentWorkoutFacts} from "@/lib/recentWorkoutFacts";
import { SPORT_OPTIONS, sportLabel } from "@/lib/sportCatalog";
import WorkoutLogWizard from "@/components/workout/WorkoutLogWizard";
import { Loader2, Plus, Activity, ArrowRight, Upload } from "lucide-react";

const PAGE_SIZE = 50;
const SUMMARY_FIELDS = [
  "id", "athlete_id", "date", "sport", "duration_minutes", "duration_seconds", "distance_km", "avg_hr",
  "session_trimp", "session_tss", "load_source",
];

const SPORTS = [{ value: "all", label: "All sports" }, ...SPORT_OPTIONS];

export default function Workouts() {
  const queryClient = useQueryClient();
  const { accountId, athlete, loading, error, refetch } = useAthlete();
  const [sport, setSport] = useState("all");
  const [manualOpen, setManualOpen] = useState(false);
  const [from,setFrom]=useState("");
  const [to,setTo]=useState("");
  const [search,setSearch]=useState("");
  const dates=historyDateRange(from,to);
  const history = useInfiniteQuery({
    queryKey: ["workout-history", accountId, athlete?.id, sport,from,to],
    enabled: Boolean(accountId&&athlete?.id&&dates.valid),
    initialPageParam: 0,
    retry: false,
    queryFn: async ({ pageParam }) => {
      const query = { athlete_id: athlete.id, ...(sport === "all" ? {} : { sport }),...(dates.range?{date:dates.range}:{}) };
      const response = await base44.entities.WorkoutSession.filter(
        query, "-date", PAGE_SIZE + 1, pageParam, SUMMARY_FIELDS,
      );
      const rows = Array.isArray(response) ? response : response?.data;
      if (!Array.isArray(rows) || rows.length > PAGE_SIZE + 1 ||
          rows.some(row => !row || typeof row.id!=="string"||!row.id ||
            row.athlete_id !== athlete.id || (sport!=="all"&&row.sport!==sport)||!validHistoryDay(row.date)||(from&&row.date<from)||(to&&row.date>to)) ||
          new Set(rows.map(row=>row.id)).size!==rows.length) {
        throw new Error("Workout history could not be verified");
      }
      return rows;
    },
    getNextPageParam: (last, _pages, offset) => last.length > PAGE_SIZE ? offset + PAGE_SIZE : undefined,
  });
  const merged=mergeHistoryPages(history.data?.pages,PAGE_SIZE);
  const workouts=dates.valid?searchLoadedWorkouts(merged.rows,search):[];
  const filtered=Boolean(search.trim()||from||to||sport!=="all");

  if (loading) {
    return (
      <PageShell maxWidth="max-w-4xl">
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading…
        </div>
      </PageShell>
    );
  }

  if (error) {
    return (
      <PageShell maxWidth="max-w-2xl">
        <div className="py-8 max-w-md mx-auto">
          <Card className="border-dashed text-center">
            <CardContent className="pt-8 pb-8 space-y-4">
              <div className="mx-auto w-12 h-12 rounded-full bg-accent flex items-center justify-center">
                <Activity className="w-6 h-6 text-accent-foreground" />
              </div>
              <h2 className="text-lg font-heading font-semibold">Couldn't reach your profile</h2>
              <p className="text-sm text-muted-foreground">
                We hit a snag loading your data. This is usually momentary, try again.
              </p>
              <div className="flex items-center justify-center gap-2">
                <Button onClick={() => void refetch()}>Retry</Button>
                <Button asChild variant="outline">
                  <Link to="/settings">Profile settings</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  if (!athlete) {
    return (
      <PageShell title="Workouts" description="Explore your saved sessions and sport-specific metrics">
        <div className="max-w-2xl mx-auto py-16 text-center text-muted-foreground">
          Create your athlete profile from the dashboard to start logging workouts.
          <div className="mt-4">
            <Button asChild>
              <Link to="/app">Go to dashboard</Link>
            </Button>
          </div>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Workouts"
      description="Explore your saved sessions and sport-specific metrics"
      maxWidth="max-w-4xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <Select value={sport} onValueChange={setSport}>
            <SelectTrigger className="w-[160px] h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SPORTS.map((s) => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-sm text-muted-foreground">
            {workouts.length} {workouts.length === 1 ? "session" : "sessions"}{history.hasNextPage ? " loaded" : ""}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setManualOpen(true)} className="gap-1.5">
            <Plus className="w-3.5 h-3.5" /> Manual
          </Button>
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link to="/import"><Upload className="w-3.5 h-3.5" /> Import</Link>
          </Button>
        </div>
      </div>

      <section aria-label="Find workouts" className="mb-4 space-y-3 rounded-lg border border-border bg-card p-3">
        <div><label htmlFor="history-search" className="text-xs font-medium">Search loaded workouts by sport or date</label>
          <Input id="history-search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="e.g. Run or 2026-11" maxLength={100}/></div>
        <div className="grid grid-cols-2 gap-2">
          <div className="min-w-0"><label htmlFor="history-from" className="text-xs font-medium">From</label><Input id="history-from" type="date" value={from} onChange={e=>setFrom(e.target.value)}/></div>
          <div className="min-w-0"><label htmlFor="history-to" className="text-xs font-medium">To</label><Input id="history-to" type="date" value={to} onChange={e=>setTo(e.target.value)}/></div>
        </div>
        {filtered&&<Button variant="ghost" size="sm" onClick={()=>{setSearch("");setFrom("");setTo("");setSport("all");}}>Clear filters</Button>}
        {search.trim()&&history.hasNextPage&&<p className="text-xs text-muted-foreground">Search covers loaded sessions only. Load more workouts or narrow the dates to find older sessions.</p>}
      </section>
      {merged.inconsistent&&<div role="alert" className="mb-3 rounded-lg border p-3 text-sm">History changed while loading. Showing only consistent pages. <Button size="sm" variant="outline" onClick={()=>void queryClient.resetQueries({queryKey:["workout-history",accountId,athlete.id,sport,from,to],exact:true})}>Reload history</Button></div>}
      {!dates.valid?<p role="alert" className="text-sm text-muted-foreground">Choose a valid date range. The start must not be after the end.</p>:history.isError && workouts.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="pt-8 pb-8 text-center space-y-3">
            <p className="text-sm text-muted-foreground">Couldn't load your workout history. This is usually momentary.</p>
            <Button onClick={() => history.refetch()}>Retry</Button>
          </CardContent>
        </Card>
      ) : history.isPending ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground">
          <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading history…
        </div>
      ) : workouts.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="pt-10 pb-10 text-center space-y-3">
            <div className="mx-auto w-12 h-12 rounded-full bg-accent flex items-center justify-center">
              <Activity className="w-6 h-6 text-accent-foreground" />
            </div>
            <h3 className="text-base font-heading font-semibold">{filtered ? "No matching loaded workouts" : "No workouts yet"}</h3>
            <p className="text-sm text-muted-foreground">
              {filtered?"Change the filters or load more history if available.":"Log a session manually or import a file to start building your history."}
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <Button onClick={() => setManualOpen(true)} className="gap-1.5">
                <Plus className="w-4 h-4" /> Log a workout
              </Button>
              <Button asChild variant="outline" className="gap-1.5">
                <Link to="/import">Import a file <ArrowRight className="w-4 h-4" /></Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            {workouts.map((workout) => {
              const load = workoutLoadPresentation(workout);
              const facts=presentRecentWorkoutFacts(workout);
              return (
                <Link
                  key={workout.id}
                  to={`/workouts/${encodeURIComponent(workout.id)}`}
                  className="flex items-center justify-between gap-3 border-b border-border last:border-0 px-4 py-3 hover:bg-accent/50 focus-visible:ring-inset focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      <Badge variant="secondary">{sportLabel(workout.sport)}</Badge>
                      <span className="text-xs text-muted-foreground">{workout.date}</span>
                    </div>
                    <p className="text-sm tabular-nums">{facts.facts.join(" · ")||"Recorded details unavailable"}</p>
                    {facts.rate&&<p className="text-xs text-muted-foreground" title={facts.rate.note}>
                      {facts.rate.label}: <strong className="text-foreground tabular-nums">{facts.rate.value}</strong>
                    </p>}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-heading font-semibold">{load.amount}</p>
                    <p className="text-xs text-muted-foreground">{load.label}</p>
                  </div>
                </Link>
              );
            })}
          </CardContent>
        </Card>
      )}

      {dates.valid&&!merged.inconsistent&&history.hasNextPage && (
        <div className="mt-4 space-y-2 text-center">
          <Button variant="outline" onClick={() => history.fetchNextPage()} disabled={history.isFetchingNextPage}>
            {history.isFetchingNextPage ? "Loading…" : "Load more workouts"}
          </Button>
          {history.isFetchNextPageError && <p role="alert" className="text-sm text-destructive">More workouts could not be loaded. Try again.</p>}
        </div>
      )}
      <WorkoutLogWizard
        key={`${accountId}:${athlete.id}`}
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        athleteId={athlete.id}
        onSaved={() => {void invalidateAthleteTrainingViews(queryClient);}}
      />
    </PageShell>
  );
}