import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Sparkles, RefreshCw, ChevronDown, ChevronUp } from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { useSubscription } from "@/hooks/useSubscription";
import { useServices } from "@/services/providers/ServiceContext";

// Deliberately do not build an LLM prompt or send workout/injury records in
// the browser. The service reconstructs strictly owner-scoped observations.
export default function CoachBriefing({ athlete }) {
  const { functionGateway } = useServices();
  const { user } = useAuth();
  const { isPro, loading: planLoading } = useSubscription();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const entitled = isPro || user?.role === "admin";

  const { data: briefing, isFetching: busy, error, refetch } = useQuery({
    queryKey: ["coach-briefing-v2", user?.id, athlete?.id],
    enabled: false,
    retry: false,
    queryFn: async () => {
      const response = await functionGateway.invoke("coachBriefing", { athlete_id: athlete.id });
      if (!response.data?.result?.assessment) throw new Error("Verified briefing was unavailable.");
      return response.data;
    },
  });

  const generate = () => {
    if (entitled && athlete?.id && !busy) void refetch({ cancelRefetch: false });
  };
  const errorStatus = error?.response?.status ?? error?.status;
  const result = briefing?.result;
  const generatedAt = Date.parse(briefing?.generated_at ?? "");
  const evidenceDay = briefing?.as_of;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
          <CardTitle className="text-sm font-heading">Training briefing</CardTitle>
          {result && <span className="text-[11px] text-muted-foreground">Evidence-based</span>}
        </div>
        {entitled && result && (
          <Button type="button" variant="ghost" size="icon" className="min-h-11 min-w-11 shrink-0"
            onClick={generate} disabled={busy} aria-label="Refresh briefing">
            <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {planLoading ? (
          <p className="text-sm text-muted-foreground">Checking your plan…</p>
        ) : !entitled ? (
          <p className="text-sm text-muted-foreground">Training briefings are included with Pro.</p>
        ) : busy && !result ? (
          <p role="status" className="text-sm text-muted-foreground">Reviewing verified training data…</p>
        ) : error && !result ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">
              {errorStatus === 429 ? "You've reached the briefing limit." : "Verified coaching data is unavailable. No assessment has been inferred."}
            </p>
            <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={generate} disabled={busy}>
              Retry
            </Button>
          </div>
        ) : result ? (
          <div className="space-y-3">
            {briefing?.weekly_source === "stored_synthesis" && (
              <p className="text-[11px] text-muted-foreground">
                Reads this week's summary
                {briefing?.adaptation_state ? ` and your ${briefing.adaptation_state} training direction` : ""}.
              </p>
            )}
            {error && <p role="status" className="text-xs text-muted-foreground">
              Refresh failed. Showing your previous briefing.
            </p>}
            {busy && <p role="status" className="text-xs text-muted-foreground">
              Refreshing. Showing your previous briefing until the new one is ready.
            </p>}
            {(Number.isFinite(generatedAt) || evidenceDay) && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {Number.isFinite(generatedAt) && <span>Generated <time dateTime={briefing.generated_at}>
                  {new Date(generatedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                </time></span>}
                {evidenceDay && <span>Evidence through <time dateTime={evidenceDay}>{evidenceDay}</time></span>}
              </div>
            )}
            <p className="text-sm leading-relaxed" data-testid="briefing-assessment">{result.assessment}</p>
            <div className="rounded-lg border px-3 py-3 text-sm">
              <p className="text-xs uppercase font-semibold tracking-wide text-muted-foreground mb-1">What to check next</p>
              <p className="leading-relaxed">{result.next_step}</p>
            </div>
            <button type="button" className="flex min-h-11 w-full items-center justify-between rounded-lg border px-3 text-sm font-medium"
              onClick={() => setDetailsOpen(v => !v)} aria-expanded={detailsOpen} aria-controls="briefing-evidence">
              <span>{detailsOpen ? "Hide evidence and limits" : "Evidence and limits"}</span>
              {detailsOpen ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
            </button>
            {detailsOpen && (
              <div id="briefing-evidence" className="space-y-2 text-xs text-muted-foreground">
                <p>{result.evidence_note}</p>
                <p>Records are observational. Missing workouts do not prove rest. Training changes may be intentional or due to gaps in imported data.</p>
                <p>Source: {briefing.source === "llm_screened" ? "Screened AI wording over verified observations" : "Deterministic observations"}.</p>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              A short review of recorded training and any verified coaching restrictions. No automatic advice or plan changes.
            </p>
            <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={generate} disabled={!athlete?.id || busy}>
              Generate briefing
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}