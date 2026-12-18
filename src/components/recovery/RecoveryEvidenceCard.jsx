import React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { selectRecoveryEvidence, useAthleteEvidence } from "@/hooks/useAthleteEvidence";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

function RecoveryMetric({ metric }) {
  const { label, state, value, unit, observedOn, description, baseline, days } = metric;
  return (
    <div className="min-w-0 rounded-md border border-border p-3">
      <dt className="text-sm font-medium">{label}</dt>
      <dd className="mt-1 space-y-1 text-xs text-muted-foreground">
        {value !== undefined && <p className="text-base font-semibold tabular-nums text-foreground">{number.format(value)} {unit}</p>}
        {observedOn && <p><time dateTime={observedOn}>{date.format(new Date(observedOn))}</time></p>}
        {state === "missing" && <p>No reading from the last two calendar days.</p>}
        {state === "unavailable" && <p>Reading couldn’t be verified.</p>}
        {state === "conflicting" && <p>Saved readings disagree for this day.</p>}
        {state === "building" && <p>Building your baseline · {days} of 7 earlier days</p>}
        {state === "compared" && <>
          <p>{description}</p>
          <p>Median {number.format(baseline)} {unit} across {days} earlier days</p>
        </>}
      </dd>
    </div>
  );
}

function RecoveryPatterns({ patterns, asOf }) {
  if (!patterns) return null;
  return <section aria-label="Recent recovery patterns" className="mt-5 border-t pt-4 space-y-3">
    <h3 className="font-heading text-sm font-semibold">Recent recovery patterns</h3>
    <p className="text-xs text-muted-foreground">Seven calendar days compared with the preceding 28 days, through <time dateTime={asOf}>{date.format(new Date(asOf))}</time> (UTC).</p>
    <dl className="grid gap-2 sm:grid-cols-3">
      {patterns.map(metric=><div key={metric.label} className="min-w-0 rounded-md border p-3">
        <dt className="text-sm font-medium">{metric.label}</dt>
        <dd className="mt-2 space-y-1 text-xs text-muted-foreground">
          {metric.state==="compared"?<>
            <p className="text-base font-semibold text-foreground tabular-nums">{number.format(metric.recent)} {metric.unit}</p>
            <p>Recent median vs {number.format(metric.baseline)} {metric.unit} earlier</p>
            <p>{metric.description}</p>
          </>:metric.state==="building"?<p>Building your recovery history</p>:<p>Pattern couldn’t be verified.</p>}
          {metric.state!=="unavailable"&&<p>{metric.recentDays}/7 recent days · {metric.baselineDays}/28 earlier days</p>}
          {metric.conflicts>0&&<p>{metric.conflicts} conflicting days excluded.</p>}
        </dd>
      </div>)}
    </dl>
    <p className="text-xs leading-relaxed text-muted-foreground">Recorded patterns only. Device protocols may differ; missing and conflicting readings are excluded. These comparisons do not determine readiness, illness or the cause of changes.</p>
  </section>;
}

export default function RecoveryEvidenceCard({ athleteId }) {
  const query = useAthleteEvidence(athleteId, selectRecoveryEvidence);
  const report = query.data;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="text-sm font-heading">Recovery observations</CardTitle>
        <Button variant="outline" size="sm" className="min-h-10"
          onClick={() => void query.refetch()} disabled={query.isFetching}>Refresh</Button>
      </CardHeader>
      <CardContent>
        {query.isLoading ? <p role="status" className="text-sm text-muted-foreground">Checking your recovery readings…</p>
          : query.isError || report?.state !== "available" ?
            <p role="status" className="text-sm text-muted-foreground">Recovery observations couldn’t be verified. You can review your saved readings below.</p> :
            <>
              <dl className="grid gap-2 sm:grid-cols-3">
                {report.metrics.map(metric => <RecoveryMetric key={metric.label} metric={metric} />)}
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">Baseline comparisons use earlier saved readings and describe each measurement separately.</p>
              <RecoveryPatterns patterns={report.patterns} asOf={report.asOf}/>
            </>}
      </CardContent>
    </Card>
  );
}