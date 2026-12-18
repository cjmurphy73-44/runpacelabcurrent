// A provider can return HTTP 200 yet report a partial, incomplete or failed
// sync. Never tell athletes their data is current unless the response
// affirmatively confirms completion.
export function summarizeProviderSyncResult(data, providerLabel, action) {
  const workoutCount = action === 'sync_historical'
    ? Math.max(0, Number(data?.imported) || 0) : 0;
  const recoveryCount = action === 'sync_recovery'
    ? Math.max(0, Number(data?.imported) || 0)
    : Math.max(0, Number(data?.recovery_imported) || 0);
  const issues = [];
  const partial = data?.success === false ||
    data?.outcome === 'partial' ||
    (Array.isArray(data?.toolErrors) && data.toolErrors.length > 0) ||
    Number(data?.errors || 0) > 0 ||
    Number(data?.write_uncertain || 0) > 0 ||
    Number(data?.archive_unavailable || 0) > 0 ||
    Number(data?.archive_deferred || 0) > 0 ||
    data?.training_load_refreshed === false;
  const archivePending = action === 'sync_historical' &&
    (Number(data?.archive_unavailable) > 0 || Number(data?.archive_deferred) > 0) &&
    Number(data?.errors ?? 0) <= Number(data?.archive_unavailable ?? 0) &&
    Number(data?.write_uncertain ?? 0) === 0 &&
    data?.training_load_refreshed !== false && !data?.error &&
    (Array.isArray(data?.error_messages) ? data.error_messages : []).every(message =>
      message === 'Some COROS original recordings could not be verified after saving.' ||
      message === 'Some long COROS originals are awaiting a later sync for archival.');
  const malformed = !data || typeof data !== 'object' ||
    data.success !== true ||
    !Number.isFinite(Number(data.imported ?? 0)) ||
    Number(data.imported ?? 0) < 0;
  // Provider failures often come as structured diagnostics rather than a
  // top-level error. Preserve their safe, bounded summaries so athletes
  // can tell a recording archive issue from a whole-service outage.
  const messages=Array.isArray(data?.error_messages)?data.error_messages:[];
  for(const message of messages.slice(0,3)){
    if(typeof message!=='string'||!message.trim())continue;
    // Do not echo private provider or SDK error bodies to the UI.
    const text=message.toLowerCase();
    issues.push(/archiv|original|recording/.test(text)
      ?'Original recording archival verification is incomplete.'
      :/load|recomput/.test(text)
        ?'Training-load calculations could not be refreshed.'
        :/writ|persist|sav/.test(text)
          ?'Some workout saves could not be confirmed.'
          :'Some provider records could not be verified.');
  }
  if(typeof data?.error==='string'&&data.error.trim())
    issues.push(/token|oauth|authori[sz]|expired|reconnect/i.test(data.error)
      ?'Provider authorisation needs attention. Review the device connection.'
      :'The provider could not confirm this sync.');
  if(Number(data?.archive_unavailable)>0&&!issues.some(x=>/recording|archive/i.test(x)))
    issues.push('Some original recordings could not be verified after saving.');
  if(Number(data?.archive_deferred)>0&&!issues.some(x=>/recording|archiv/i.test(x)))
    issues.push('Some original recordings are awaiting archival verification.');
  if(Number(data?.write_uncertain)>0&&!issues.some(x=>/sav|writ|persist/i.test(x)))
    issues.push('Some workout saves could not be confirmed.');
  if(data?.training_load_refreshed===false&&!issues.some(x=>/load/i.test(x)))
    issues.push('Training-load calculations have not finished.');
  // A provider can report which individual signal failed. Name it, so "recovery sync
  // incomplete" is never the only thing the athlete can act on.
  if (Array.isArray(data?.failed_signals)) {
    for (const label of data.failed_signals.slice(0, 3)) {
      if (typeof label !== 'string' || !label.trim()) continue;
      const message = `${label.trim()} could not be imported.`;
      if (!issues.includes(message)) issues.push(message);
    }
  }
  if (partial || malformed) {
    if(!issues.length)issues.push(`${providerLabel} ${action === 'sync_recovery' ? 'recovery' : 'workout'} sync incomplete; the provider did not confirm a complete result.`);
  }
  return {
    workouts: workoutCount,
    recovery: recoveryCount,
    issues: [...new Set(issues)],
    completed: !partial && !malformed,
    ...(archivePending ? { archivePending: true } : {}),
  };
}