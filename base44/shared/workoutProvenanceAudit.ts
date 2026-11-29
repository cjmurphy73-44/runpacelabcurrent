// Read-only master-session provenance diagnostic. This does not verify source
// OAuth state, raw FIT access, stream durability or today's provider availability.
const MAX_PROVIDER_ID = 256;
const HEX = /^[0-9a-f]{64}$/i;
const ALLOWED = new Set(['garmin','coros','strava','polar','suunto','fitbit','oura','whoop','withings','manual','upload']);
const FORMAT = new Set(['fit','tcx','csv','webhook']);
const isString = (v: unknown): v is string => typeof v === 'string';
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export type ProvenanceRow = {
  id?: string; source_provider?: unknown; provider_activity_id?: unknown;
  original_recording_sha256?: unknown; source_format?: unknown;
  load_source?: unknown; load_coverage_pct?: unknown;
};
export function auditWorkoutProvenance(rows: unknown) {
  if (!Array.isArray(rows)) return { state:'unavailable' as const };
  const providerKeys = new Set<string>(), recordingHashes = new Set<string>();
  const sourceCounts = { provider_identified:0, file_hash_identified:0, unknown_origin:0,
    collisions:0, invalid_identity:0, hr_stream_coverage_reported:0,
    summary_estimated:0, unknown_load_method:0, suspicious_coverage:0 };
  const providers: Record<string,number> = {};
  const formats: Record<string,number> = {};
  for (const row of rows as ProvenanceRow[]) {
    if (!row || !isString(row.id) || !row.id) {sourceCounts.invalid_identity++;continue;}
    const provider = isString(row.source_provider) ? row.source_provider.toLowerCase() : '';
    const activity = row.provider_activity_id;
    const hasProvider = ALLOWED.has(provider) && isString(activity) && activity.length>0 &&
      activity.length<=MAX_PROVIDER_ID;
    if (hasProvider) {
      const key = JSON.stringify([provider, activity]);
      if (providerKeys.has(key)) sourceCounts.collisions++;
      else providerKeys.add(key);
      sourceCounts.provider_identified++;
    } else if (row.source_provider !== undefined || activity !== undefined) {
      sourceCounts.invalid_identity++;
    }
    const sha = row.original_recording_sha256;
    const hasHash = isString(sha) && HEX.test(sha);
    if (hasHash) {
      if (recordingHashes.has(sha.toLowerCase())) sourceCounts.collisions++;
      else recordingHashes.add(sha.toLowerCase());
      sourceCounts.file_hash_identified++;
    } else if (sha !== undefined && sha !== null) sourceCounts.invalid_identity++;
    if (!hasProvider && !hasHash) sourceCounts.unknown_origin++;
    const safeProvider = ALLOWED.has(provider) ? provider : 'unknown';
    providers[safeProvider]=(providers[safeProvider]||0)+1;
    const safeFormat = isString(row.source_format) && FORMAT.has(row.source_format) ? row.source_format : 'unclassified';
    formats[safeFormat]=(formats[safeFormat]||0)+1;
    const coverage = row.load_coverage_pct;
    const covered = row.load_source==='stream' && number(coverage) && coverage>=80 && coverage<=100;
    if (covered) sourceCounts.hr_stream_coverage_reported++;
    else if (row.load_source==='summary') sourceCounts.summary_estimated++;
    else sourceCounts.unknown_load_method++;
    if (row.load_source==='stream' && (!number(coverage) || coverage<80 || coverage>100) ||
      row.load_source==='summary' && number(coverage) && coverage>0) sourceCounts.suspicious_coverage++;
  }
  return {
    state:'source_metadata_audit_only' as const,
    examined_rows:rows.length,
    sources:providers, formats, counts:sourceCounts,
    conflicting_recording_identity:sourceCounts.collisions>0,
    durable_recording_coverage: { state:'not_verified', verified_full_recordings:0,
      reason:'no_complete_manifest_and_chunk_readback_in_this_api' },
    trustworthy_longitudinal_uniqueness:sourceCounts.collisions===0 && sourceCounts.invalid_identity===0,
    uncertainty:[
      'Provider activity IDs and file hashes are checked only when present; missing identifiers do not establish uniqueness.',
      'A stream load flag with HR coverage does not prove the original sample recording is durably stored or complete.',
      'Complete durability requires owner-scoped immutable manifest, exhaustive chunk reads and cryptographic full-stream verification.',
      'Provider metadata cannot establish current connection state, checkout availability, or original-file integrity.',
      'Duplicate source identities require reconciliation rather than silently doubling longitudinal workload.',
    ],
  };
}
