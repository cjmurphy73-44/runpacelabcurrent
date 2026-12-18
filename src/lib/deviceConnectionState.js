// One contract for "is my device connected?" across every surface.
//
// Before this, the dashboard strip, the settings cards and the imports cards each
// derived their own wording from the same status response, and a *failed* status
// check rendered as "Not connected" in one place and "Connection state
// unavailable" in another. A broken check and a genuinely empty account must never
// look the same, so "unknown" is a first-class state here rather than an absence.

export const DEVICE_STATE = {
  CHECKING: "checking",
  CONNECTED: "connected",
  NEEDS_ATTENTION: "needs_attention",
  NOT_CONNECTED: "not_connected",
  UNKNOWN: "unknown",
};

// Absolute time, not "3 days ago": an athlete comparing two surfaces should read
// the same instant in both, and relative wording drifts between renders.
export function lastSyncLabel(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function deviceConnectionState({ status, failed = false, checking = false } = {}) {
  if (checking) {
    return {
      state: DEVICE_STATE.CHECKING,
      label: "Checking",
      sentence: "Checking your connection…",
    };
  }

  // `failed` covers a rejected status call; a status object without either flag
  // covers a provider that answered with something we cannot interpret.
  const interpretable =
    status && (typeof status.connected === "boolean" || typeof status.needs_reconnect === "boolean");
  if (failed || !interpretable) {
    return {
      state: DEVICE_STATE.UNKNOWN,
      label: "Status unavailable",
      sentence: "Connection state unavailable right now. This does not mean the device is disconnected.",
    };
  }

  if (status.needs_reconnect) {
    return {
      state: DEVICE_STATE.NEEDS_ATTENTION,
      label: "Needs attention",
      sentence: "Authorization expired. Reconnect to resume syncing.",
    };
  }

  if (status.connected) {
    const last = lastSyncLabel(status.last_sync_at);
    return {
      state: DEVICE_STATE.CONNECTED,
      label: "Connected",
      sentence: last ? `Last sync ${last}` : "Connected, waiting for the first sync",
    };
  }

  return {
    state: DEVICE_STATE.NOT_CONNECTED,
    label: "Not connected",
    sentence: "Not connected",
  };
}