import React, { useCallback, useEffect, useRef, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQueryClient } from "@tanstack/react-query";
import { summarizeProviderSyncResult } from "@/lib/providerSyncResult";
import { Button } from "@/components/ui/button";
import {
  Watch, Loader2, Link2, CheckCircle2, RefreshCw, Unlink, AlertTriangle,
} from "lucide-react";

// Plain-language Garmin connection state. Mirrors the COROS card: the athlete can
// tell at a glance whether data is flowing, what is being synced, when it last
// worked, and what to do about it, without reading an error code.
const SYNCED = "Workouts, sleep, HRV and resting heart rate";

function whenLabel(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export default function GarminConnectionCard({ athleteId }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);
  const [consentLink, setConsentLink] = useState(null);
  const returnPending = useRef(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await base44.functions.invoke("garminSync", { action: "status" });
      const next = res?.data || res || null;
      setStatus(next);
      return next;
    } catch (e) {
      // A failed check must not read as "not connected", that would send someone
      // through a reconnect they don't need. The state is explicitly unknown.
      setStatus({ unknown: true });
      setError(e?.response?.data?.error || "Couldn't check your Garmin connection just now.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  useEffect(() => {
    const onReturn = async () => {
      if (!returnPending.current || document.visibilityState !== "visible") return;
      returnPending.current = false;
      setConsentLink(null);
      const next = await loadStatus();
      setInfo(next?.connected ? "Garmin is connected." : null);
    };
    window.addEventListener("focus", onReturn);
    window.addEventListener("pageshow", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [loadStatus]);

  const connect = async () => {
    setConnecting(true); setError(null); setInfo(null); setConsentLink(null);
    try {
      const res = await base44.functions.invoke("garminSync", { action: "authorize" });
      const data = res?.data || res;
      if (!data?.authorize_url) throw new Error(data?.error || "Garmin isn't accepting new connections right now.");
      const url = new URL(data.authorize_url);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("Could not open Garmin securely.");
      if (window.self !== window.top) {
        const popup = window.open(url.href, "_blank");
        if (!popup) {
          setConsentLink(url.href);
          return;
        }
      } else {
        returnPending.current = true;
        window.location.assign(url.href);
      }
      returnPending.current = true;
      setInfo("Finish authorizing in Garmin, then return here.");
    } catch (e) {
      returnPending.current = false;
      setError(e?.response?.data?.error || e?.data?.error || e?.message || "Could not start the Garmin connection.");
    } finally {
      setConnecting(false);
    }
  };

  const syncNow = async () => {
    setSyncing(true); setError(null); setInfo(null);
    try {
      const res = await base44.functions.invoke("garminSync", { action: "sync_historical" });
      const data = res?.data || res;
      const outcome = summarizeProviderSyncResult(data, "Garmin", "sync_historical");
      if (outcome.workouts || outcome.recovery) {
        await Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: ["athlete-understanding-readonly-v5"] }),
          queryClient.invalidateQueries({ queryKey: ["workouts"] }),
          queryClient.invalidateQueries({ queryKey: ["daily-metrics"] }),
        ]);
      }
      if (outcome.issues.length) {
        setError(`Sync incomplete. ${outcome.workouts} workouts and ${outcome.recovery} recovery days confirmed. ${outcome.issues.join(" · ")}`);
      } else if (!outcome.workouts && !outcome.recovery) {
        setInfo("Already up to date. No new workouts or recovery days found.");
      } else {
        setInfo(`Imported ${outcome.workouts} workouts and ${outcome.recovery} recovery days. Training evidence will refresh.`);
      }
      await loadStatus();
    } catch (e) {
      setError(e?.response?.data?.error || "Couldn't sync from Garmin. Your existing data is untouched.");
    }
    setSyncing(false);
  };

  const disconnect = async () => {
    if (!window.confirm("Disconnect Garmin? Automatic syncing stops until you reconnect. Your imported workouts stay.")) return;
    setDisconnecting(true); setError(null); setInfo(null);
    try {
      await base44.functions.invoke("garminSync", { action: "disconnect" });
      setStatus({ connected: false, needs_reconnect: false });
    } catch (e) {
      setError(e?.response?.data?.error || "Couldn't disconnect Garmin.");
    }
    setDisconnecting(false);
  };

  const connected = Boolean(status?.connected);
  const needsReconnect = Boolean(status?.needs_reconnect);
  const unknown = Boolean(status?.unknown);
  const lastSync = whenLabel(status?.last_sync_at);

  const stateLine = loading
    ? "Checking…"
    : unknown
      ? "Connection state unavailable right now."
      : connected
        ? lastSync ? `Last sync ${lastSync}` : "Connected, sync whenever you're ready"
        : needsReconnect
          ? "Authorization expired, reconnect to resume syncing"
          : "Not connected";

  return (
    <div className="space-y-2">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 p-3 border border-border rounded-md">
        <div className="flex items-start gap-3 min-w-0">
          <div className="bg-muted p-2 rounded text-muted-foreground shrink-0">
            <Watch className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium flex items-center flex-wrap gap-2">
              Garmin Connect
              {connected && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Connected
                </span>
              )}
              {needsReconnect && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-warning">
                  <AlertTriangle className="w-3.5 h-3.5" /> Needs attention
                </span>
              )}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">{stateLine}</p>
            <p className="text-xs text-muted-foreground mt-1">{SYNCED}.</p>
            {connected && status?.last_error && (
              <p className="text-xs text-destructive mt-1">{status.last_error}</p>
            )}
            {needsReconnect && (
              <p className="text-xs text-muted-foreground mt-1">Your imported workouts are safe, reconnecting resumes new data only.</p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2 w-full sm:w-auto sm:items-end shrink-0">
          {connected ? (
            <>
              <Button variant="outline" size="sm" onClick={syncNow} disabled={syncing} className="w-full justify-center min-h-[44px]">
                {syncing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
                Sync now
              </Button>
              <Button variant="ghost" size="sm" onClick={disconnect} disabled={disconnecting} className="w-full justify-center min-h-[44px]">
                {disconnecting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Unlink className="w-4 h-4 mr-2" />}
                Disconnect
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={connect} disabled={connecting || loading} className="w-full justify-center min-h-[44px]">
              {connecting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : needsReconnect ? <Link2 className="w-4 h-4 mr-2" /> : <Link2 className="w-4 h-4 mr-2" />}
              {needsReconnect ? "Reconnect Garmin" : "Connect Garmin"}
            </Button>
          )}
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {consentLink && (
        <a className="text-sm font-medium text-primary underline" href={consentLink} target="_blank" rel="noopener noreferrer"
          onClick={() => { returnPending.current = true; }}>
          Open Garmin consent
        </a>
      )}
      {info && <p className="text-sm text-primary break-words">{info}</p>}
      <p className="text-xs text-muted-foreground">
        Prefer not to connect an account? Export a <span className="font-medium">.fit</span> or{" "}
        <span className="font-medium">.csv</span> from Garmin Connect and upload it under Import workout files, it
        carries the same measured data.
      </p>
    </div>
  );
}