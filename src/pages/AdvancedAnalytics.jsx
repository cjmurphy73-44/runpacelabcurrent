import React from "react";
import {Link} from "react-router-dom";
import {useAthlete} from "@/hooks/useAthlete";
import PageShell from "@/components/layout/PageShell";
import FitnessTrendCharts from "@/components/analytics/FitnessTrendCharts";
import PowerPaceHistograms from "@/components/analytics/PowerPaceHistograms";
import RaceTaperCalculator from "@/components/analytics/RaceTaperCalculator";
import AnomalyAlertBanner from "@/components/analytics/AnomalyAlertBanner";
import AnalyticsOverview from "@/components/analytics/AnalyticsOverview";
import {Loader2,CalendarClock,Activity,ChartNoAxesCombined,ArrowRight} from "lucide-react";
import {Card,CardContent} from "@/components/ui/card";
import {Button} from "@/components/ui/button";
import CollapsibleSection from "@/components/ui/CollapsibleSection";

export default function AdvancedAnalytics(){
 const {athlete,loading,error,refetch}=useAthlete();
 if(loading)return <PageShell title="Training Analytics"><div role="status" className="flex justify-center py-20 text-sm text-muted-foreground">
  <Loader2 className="mr-2 h-5 w-5 animate-spin"/> Loading athlete context…
 </div></PageShell>;
 if(error)return <PageShell title="Training Analytics">
   <div role="status" className="mx-auto max-w-md space-y-3 rounded-xl border p-5">
    <h2 className="font-heading font-semibold">Couldn't reach your profile</h2>
    <p className="text-sm text-muted-foreground">Your data has not been replaced or reset. Retry the read or check profile settings.</p>
    <div className="flex flex-wrap gap-2"><Button onClick={()=>void refetch()}>Retry</Button>
      <Button asChild variant="outline"><Link to="/settings">Profile settings</Link></Button></div>
   </div>
 </PageShell>;
 if(!athlete)return <PageShell title="Training Analytics">
   <div className="space-y-2 py-12 text-center text-sm text-muted-foreground">
    <p>Set up your athlete profile to explore training analytics.</p>
    <Link to="/app" className="inline-flex min-h-10 items-center font-semibold text-primary hover:underline">Go to Dashboard</Link>
   </div>
 </PageShell>;
 return <PageShell title="Training Analytics"
    description="Recorded progression first. Deeper models and planning tools when you need them."
    maxWidth="max-w-5xl">
  <div className="space-y-5">
   <AnomalyAlertBanner athleteId={athlete.id} maxHr={athlete.max_heart_rate}/>
   <Card><CardContent className="space-y-5 p-4 sm:p-6">
    <AnalyticsOverview athlete={athlete}/>
   </CardContent></Card>
   <div className="grid gap-3 sm:grid-cols-2">
    <Link to="/pbs" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring">
     <div><p className="font-heading font-semibold">Personal Records</p>
       <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Best recorded efforts with source and timing context</p></div>
     <ArrowRight className="h-4 w-4 shrink-0 text-primary"/>
    </Link>
    <Link to="/workouts" className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring">
     <div><p className="font-heading font-semibold">Workout History</p>
       <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Explore comparable sessions and their original recordings</p></div>
     <ArrowRight className="h-4 w-4 shrink-0 text-primary"/>
    </Link>
   </div>
   <section aria-labelledby="analytics-deep-title" className="space-y-3">
    <div><h2 id="analytics-deep-title" className="font-heading text-lg font-semibold">Explore deeper</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">Optional technical views. Estimates are models, not direct measurements or return-to-training decisions.</p>
    </div>
    <CollapsibleSection title="Training-load models" subtitle="CTL, ATL, TSB and recorded weekly load" icon={ChartNoAxesCombined}>
      <p className="text-xs leading-relaxed text-muted-foreground">Models depend on sufficient history and correctly classified load. CTL and ATL are not direct measurements of fitness or fatigue; TRIMP is not interchangeable with TSS.</p>
      <FitnessTrendCharts athleteId={athlete.id}/>
    </CollapsibleSection>
    <CollapsibleSection title="Power and pace distributions" subtitle="Sport-specific recorded measurements" icon={Activity}>
      <p className="text-xs leading-relaxed text-muted-foreground">Interpret histograms alongside recording completeness and sensor provenance. No missing pace or power samples are inferred.</p>
      <PowerPaceHistograms athleteId={athlete.id} maxHr={athlete.max_heart_rate}
       lthr={athlete.lactate_threshold_hr} ftpWatts={athlete.ftp_watts}/>
    </CollapsibleSection>
    <CollapsibleSection title="Race taper planning" subtitle="Optional model, not an automatic prescription" icon={CalendarClock}>
      <p className="text-xs text-muted-foreground">Review assumptions and coach restrictions before changing training. The calculator does not modify your plan.</p>
      <RaceTaperCalculator athlete={athlete}/>
    </CollapsibleSection>
   </section>
   <p className="text-xs leading-relaxed text-muted-foreground">Experimental mixed-unit load and day-level compliance charts are withheld from this screen until their evidence contracts can be validated. Saved workouts and existing plans are unchanged.</p>
  </div>
 </PageShell>;
}
