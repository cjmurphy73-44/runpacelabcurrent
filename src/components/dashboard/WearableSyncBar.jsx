import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { summarizeProviderSyncResult } from "@/lib/providerSyncResult";
import {invalidateAthleteTrainingViews} from "@/lib/invalidateAthleteTrainingViews";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { RefreshCw, Watch, AlertTriangle, ChevronDown } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import ConnectionHealthBanner from "@/components/dashboard/ConnectionHealthBanner";
import { lastSyncLabel } from "@/lib/deviceConnectionState";
import { localCalendarDate } from "@/lib/localCalendarDate";

const PROVIDERS = [
  { fn: "corosSync", label: "COROS", syncActions: ["sync_historical", "sync_recovery"] },
  { fn: "garminSync", label: "Garmin", syncActions: ["sync_historical"] },
];

export default function WearableSyncBar({ onSynced, showConnect = true }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [syncing, setSyncing] = useState(false);
  const [syncResult,setSyncResult]=useState(null);
  const { data: connections, isFetching, refetch } = useQuery({
    queryKey: ["wearable-status", user?.id],
    enabled: Boolean(user?.id),
    staleTime: 60_000,
    retry: false,
    queryFn: () => Promise.all(PROVIDERS.map(async (provider) => {
      try {
        const { data } = await base44.functions.invoke(provider.fn, { action: "status" });
        return { ...provider, status: data };
      } catch {
        return { ...provider, status: null };
      }
    })),
  });

  if (!connections) return null;

  const connected = connections.filter(({ status }) => status?.connected && !status?.needs_reconnect);
  const broken = connections.filter(({ status }) => status?.needs_reconnect === true);
  const unknown = connections.filter(({ status }) =>
    typeof status?.connected !== "boolean" && typeof status?.needs_reconnect !== "boolean");
  const unresolved=connected.filter(({status})=>typeof status.last_error==="string"&&status.last_error.trim().length>0);

  const handleSync = async () => {
    setSyncing(true);
    setSyncResult(null);
    let imported = 0;
    let recovered = 0;
    const problems = [];
    let archivePending = false;
    let otherProblems = false;
    try {
      for (const { fn, label, syncActions } of connected) {
        for (const action of syncActions) {
          try {
            // `today` lets the provider attribute an overnight record to the athlete's own
            // calendar date instead of the server's UTC date.
            const { data } = await base44.functions.invoke(fn, { action, today: localCalendarDate() });
            const outcome = summarizeProviderSyncResult(data, label, action);
            imported += outcome.workouts;
            recovered += outcome.recovery;
            problems.push(...outcome.issues);
            archivePending ||= outcome.archivePending === true;
            otherProblems ||= !outcome.completed && !outcome.archivePending;
          } catch (error) {
            // Do not display arbitrary provider/server messages that could
            // contain private response content or credentials.
            otherProblems = true;
            problems.push(`${label} ${action === "sync_recovery" ? "recovery" : "workout"} sync could not complete.`);
          }
        }
      }
      await refetch();
      // A recorded workout or recovery import changes more than the Home list.
      // Explicitly invalidate the evidence/fitness state caches. This is needed
      // even after a partial sync because some rows may have been saved.
      if (imported || recovered) {
        await invalidateAthleteTrainingViews(queryClient);
        onSynced?.();
      }
      if (problems.length) {
        // Persistent and actionable, but never a huge global red overlay.
        // Do not imply a partial sync was a success.
        setSyncResult({state:"partial",workouts:imported,recovery:recovered,
          archiveOnly: archivePending && !otherProblems, issues:[...new Set(problems)].slice(0,5)});
      } else {
        setSyncResult(null);
        toast({
          title: (imported + recovered) ? `Synced ${imported} workout${imported === 1 ? "" : "s"} and ${recovered} recovery day${recovered === 1 ? "" : "s"}` : "Already up to date",
          description: (imported + recovered) ? "Your dashboard and recorded training evidence are refreshing." : "No new workouts or recovery data found.",
        });
      }
    } catch {
      setSyncResult({state:"partial",workouts:imported,recovery:recovered,
        issues:["Could not confirm the latest sync. Your existing workouts are still available."]});
    } finally {
      setSyncing(false);
    }
  };

  const hasStatusIssue = broken.length > 0 || unknown.length > 0;
  // Name only what was actually imported, so a recovery-only sync never reads as
  // "0 workouts and 15 recovery days".
  const importedPhrase = (() => {
    if (!syncResult) return "";
    const parts = [];
    if (syncResult.workouts) parts.push(`${syncResult.workouts} workout${syncResult.workouts === 1 ? "" : "s"}`);
    if (syncResult.recovery) parts.push(`${syncResult.recovery} recovery day${syncResult.recovery === 1 ? "" : "s"}`);
    if (!parts.length) return "";
    return `${parts.join(" and ")} reported imported`;
  })();
  if (connected.length === 0 && !hasStatusIssue && !showConnect) return null;

  return (
    <div className="space-y-2">
      <ConnectionHealthBanner broken={broken} unknown={unknown} checking={isFetching} onRefresh={refetch} />
      {!syncResult&&unresolved.length>0&&
        <div role="status" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2.5 text-xs">
          <span className="inline-flex min-w-0 items-center gap-2 text-muted-foreground">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true"/>
            {unresolved.map(({label})=>label).join(" and ")} reported an earlier sync issue. The connection may still be active, but data completeness is unverified.
          </span>
          <Link to="/import#devices" className="inline-flex min-h-9 items-center font-semibold text-primary hover:underline">Review device</Link>
        </div>}
      {syncResult?.state==="partial"&&
        <section role="status" aria-label={syncResult.archiveOnly ? "Original recording needs attention" : "Device sync needs attention"}
          className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-3 text-sm">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true"/>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-semibold">{syncResult.archiveOnly ? "Original recording needs attention" : "Device sync needs attention"}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {syncResult.archiveOnly
                  ? "Workout and recovery sync finished. Some original recordings still need verification."
                  : importedPhrase
                  ? `${importedPhrase}, but the sync was not fully verified.`
                  :"No new workouts or recovery days were confirmed. Your saved history remains available."}
              </p>
              <details className="pt-1">
                <summary className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium">
                  Why was it incomplete? <ChevronDown className="h-3 w-3" aria-hidden="true"/>
                </summary>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-muted-foreground">
                  {syncResult.issues.map((issue,i)=><li key={i} className="break-words">{issue}</li>)}
                </ul>
              </details>
              <Link to={syncResult.archiveOnly ? "/workouts" : "/import#devices"} className="inline-flex min-h-9 items-center text-xs font-semibold text-primary hover:underline">
                {syncResult.archiveOnly ? "Review workouts" : "Check device connections"}
              </Link>
            </div>
            <button type="button" onClick={()=>setSyncResult(null)}
              className="min-h-9 shrink-0 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted"
              aria-label="Dismiss sync result">Dismiss</button>
          </div>
        </section>
      }
      {connected.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card/60 px-3 py-2">
          <ul aria-label="Connected devices" className="min-w-0 space-y-1.5 text-xs">
            {connected.map(({ label, status }) => {
              const lastSync = lastSyncLabel(status.last_sync_at);
              const hadIssue = unresolved.some(device => device.label === label);
              return <li key={label} className="flex items-start gap-1.5">
                <Watch className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-medium">{label} connected</p>
                  <p className="text-muted-foreground">{hadIssue
                    ? "Last sync reported an issue"
                    : lastSync ? `Last sync ${lastSync}` : "Waiting for the first sync"}</p>
                </div>
              </li>;
            })}
          </ul>
          <Button size="sm" variant="outline" onClick={handleSync} disabled={syncing || isFetching} className="min-h-11 shrink-0">
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />
            {syncing ? "Syncing…" : "Sync now"}
          </Button>
        </div>
      )}
      {connected.length === 0 && !hasStatusIssue && showConnect && (
        <Link to="/import#devices" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline">
          <Watch className="h-4 w-4 text-primary" aria-hidden="true" /> Connect a device
        </Link>
      )}
    </div>
  );
}