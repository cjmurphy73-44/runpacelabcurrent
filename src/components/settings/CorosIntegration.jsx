import React, { useEffect, useState, useCallback } from "react";
import { base44 } from "@/api/base44Client";
import { useQueryClient } from "@tanstack/react-query";
import { summarizeProviderSyncResult } from "@/lib/providerSyncResult";
import { deviceConnectionState } from "@/lib/deviceConnectionState";
import { localCalendarDate } from "@/lib/localCalendarDate";
import CorosRecoverySignals from "@/components/settings/CorosRecoverySignals";
import { Button } from "@/components/ui/button";
import { Loader2, Link2, CheckCircle2, RefreshCw, Unlink, Activity } from "lucide-react";

export default function CorosIntegration({ athleteId }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState(null);
  const [statusUnknown, setStatusUnknown] = useState(false);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncingRecovery, setSyncingRecovery] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);
  const [signals, setSignals] = useState([]);
  const [diagnosing, setDiagnosing] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await base44.functions.invoke("corosSync", { action: "status" });
      setStatus(res.data || res);
      setStatusUnknown(false);
    } catch {
      // A failed check is not a disconnection. Reporting "Not connected" here was
      // what made a broken deploy and an empty account look identical.
      setStatusUnknown(true);
    }
    setLoading(false);
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  const connect = async () => {
    if (!window.confirm("Before we open COROS: make sure you're already logged into coros.com in this browser and ready to approve quickly, COROS's authorization window is only about a minute. Continue?")) return;
    setConnecting(true); setError(null); setInfo(null);
    try {
      const res = await base44.functions.invoke("corosSync", { action: "authorize" });
      const url = res?.data?.authorize_url || res?.authorize_url;
      if (!url) throw new Error(res?.data?.error || res?.error || "No authorize URL returned");
      // OAuth cross-site redirects must run in a top-level window so the provider's
      // SameSite=Lax state cookie survives the redirect back into its callback.
      // Inside an iframe (builder preview) that cookie is dropped → "Invalid state".
      if (window.self !== window.top) {
        const popup = window.open(url, "_blank");
        if (!popup) {
          // Pop-up was blocked (common after an async await in an iframe). Surface the
          // URL so the athlete can open it manually instead of the button doing nothing.
          setInfo(`Pop-up was blocked. Open COROS manually: ${url}`);
          setConnecting(false);
          return;
        }
        const onFocus = () => { loadStatus(); setConnecting(false); };
        window.addEventListener("focus", onFocus, { once: true });
      } else {
        window.location.href = url;
      }
    } catch (e) {
      setError(e?.response?.data?.error || e?.data?.error || e?.message || "Could not start COROS connection.");
      setConnecting(false);
    }
  };

  const syncHistorical = async () => {
    setSyncing(true); setError(null); setInfo(null);
    try {
      const res = await base44.functions.invoke("corosSync", { action: "sync_historical" });
      const data = res.data || res;
      const parts = [`Imported ${data.imported ?? 0} of ${data.records_found ?? 0} found`];
      if (data.duplicates) parts.push(`${data.duplicates} existing workouts`);
      if (data.recordings_recovered) parts.push(`${data.recordings_recovered} recordings recovered`);
      if (data.summary_only) parts.push(`${data.summary_only} new summaries without usable recordings`);
      if (data.archive_verified) parts.push(`${data.archive_verified} full original recordings verified`);
      if (data.archive_deferred) parts.push(`${data.archive_deferred} full originals queued for a later sync`);
      if (data.archive_unavailable) parts.push(`${data.archive_unavailable} original recordings not verified`);
      if (data.errors) parts.push(`${data.errors} sync or recording issues`);
      const outcome = summarizeProviderSyncResult(data, "COROS", "sync_historical");
      if (outcome.workouts || data.recordings_recovered || data.archive_verified) {
        await queryClient.invalidateQueries({ queryKey: ["athlete-understanding-readonly-v5"] });
        await queryClient.invalidateQueries({ queryKey: ["workouts"] });
      }
      if (outcome.issues.length) setError(`COROS sync incomplete. ${outcome.issues.join(" · ")}`);
      setInfo(parts.join(" · ") + ".");
      loadStatus();
    } catch (e) {
      setError(e?.response?.data?.error || "Historical sync failed.");
    }
    setSyncing(false);
  };

  const syncRecovery = async () => {
    setSyncingRecovery(true); setError(null); setInfo(null); setSignals([]);
    try {
      const res = await base44.functions.invoke("corosSync", {
        action: "sync_recovery",
        today: localCalendarDate(),
      });
      const data = res.data || res;
      const outcome = summarizeProviderSyncResult(data, "COROS", "sync_recovery");
      setSignals(Array.isArray(data?.signals) ? data.signals : []);
      if (outcome.recovery) {
        await Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: ["athlete-understanding-readonly-v5"] }),
          queryClient.invalidateQueries({ queryKey: ["daily-metrics"] }),
        ]);
      }
      if (outcome.issues.length) setError(`Recovery sync incomplete. ${outcome.issues.join(" · ")}`);
      else setInfo(`Imported ${outcome.recovery} recovery day(s) from COROS.`);
      loadStatus();
    } catch (e) {
      setSignals(Array.isArray(e?.response?.data?.signals) ? e.response.data.signals : []);
      setError(e?.response?.data?.error || "Recovery sync failed.");
    }
    setSyncingRecovery(false);
  };

  // Real-account acceptance: asks COROS directly which recovery tools it offers and what
  // each one currently returns, so a provider format change is visible rather than silent.
  const diagnoseRecovery = async () => {
    setDiagnosing(true); setError(null); setInfo(null); setSignals([]);
    try {
      const res = await base44.functions.invoke("corosSync", {
        action: "diagnose_recovery",
        today: localCalendarDate(),
      });
      const data = res.data || res;
      if (data?.error) throw new Error(data.error);
      setSignals(Array.isArray(data?.signals) ? data.signals : []);
      const toolCount = Array.isArray(data?.candidates_present) ? data.candidates_present.length : 0;
      setInfo(
        `COROS offers ${toolCount} recovery tool(s). ${data?.dates_found ?? 0} day(s) of data in the last ${data?.window?.days ?? 0} days.`,
      );
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || "Could not check COROS recovery signals.");
    }
    setDiagnosing(false);
  };

  const disconnect = async () => {
    if (!window.confirm("Disconnect your COROS account? Auto-sync from COROS will stop until you reconnect.")) return;
    setDisconnecting(true); setError(null);
    try {
      await base44.functions.invoke("corosSync", { action: "disconnect" });
      setStatus(null);
    } catch (e) {
      setError(e?.response?.data?.error || "Could not disconnect.");
    }
    setDisconnecting(false);
  };

  const connected = status?.connected;
  const needsReconnect = status?.needs_reconnect;
  const deviceState = deviceConnectionState({ status, failed: statusUnknown, checking: loading });

  return (
    <div className="space-y-2">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3 border border-border rounded-md">
        <div className="flex items-center gap-3">
          <div className="bg-muted p-2 rounded text-muted-foreground">
            <Link2 className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-medium flex items-center gap-2">
              COROS
              {connected && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                </span>
              )}
            </p>
            <p className="text-xs text-muted-foreground">{deviceState.sentence}</p>
            {needsReconnect && (
              <p className="text-xs text-destructive mt-0.5">Your COROS login expired. Your imported workouts are safe.</p>
            )}
            {connected && status?.last_error && (
              <p className="text-xs text-destructive mt-0.5">
                {String(status.last_error).split(";").map((s) => s.trim()).filter(Boolean).filter((s, i, arr) => arr.indexOf(s) === i).join("; ")}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-2 w-full sm:w-auto sm:items-end">
          {connected ? (
            <>
              <div className="flex flex-col gap-2 w-full">
                <Button variant="outline" size="sm" onClick={syncHistorical} disabled={syncing} className="w-full justify-center min-h-[44px]">
                  {syncing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
                  Sync workouts
                </Button>
                <Button variant="outline" size="sm" onClick={syncRecovery} disabled={syncingRecovery} className="w-full justify-center min-h-[44px]">
                  {syncingRecovery ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
                  Sync recovery
                </Button>
                <Button variant="ghost" size="sm" onClick={diagnoseRecovery} disabled={diagnosing} className="w-full justify-center min-h-[44px]">
                  {diagnosing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Activity className="w-4 h-4 mr-2" />}
                  Check recovery signals
                </Button>
              </div>
              <Button variant="ghost" size="sm" onClick={disconnect} disabled={disconnecting} className="w-full sm:w-auto justify-center min-h-[44px]">
                {disconnecting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Unlink className="w-4 h-4 mr-2" />}
                Disconnect
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={connect} disabled={connecting} className="w-full sm:w-auto justify-center min-h-[44px]">
              {connecting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Link2 className="w-4 h-4 mr-2" />}
              {needsReconnect ? "Reconnect COROS" : "Connect COROS Account"}
            </Button>
          )}
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {info && <p role="status" className="text-sm text-primary">{info}</p>}
      <CorosRecoverySignals signals={signals} />
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Heads up:</span> COROS's authorization window is short
          (about a minute). For a reliable connection, <span className="font-medium">log into coros.com in this
          browser first</span>, then click Connect and approve quickly. If it still fails, the manual export
          below always works.
        </p>
        <p className="text-xs text-muted-foreground">
          Prefer a manual export? Drag exported <span className="font-medium">.fit</span> files from the COROS app
          (Profile → Workout → Export Data) into the bulk importer on the dashboard.
        </p>
      </div>
    </div>
  );
}