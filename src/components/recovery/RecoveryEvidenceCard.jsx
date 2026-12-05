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
            </>}
      </CardContent>
    </Card>
  );
}
