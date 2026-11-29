import { verifyRecordingReadback, type RecordingManifest } from './recordingChunkManifest.ts';

// Read-only verification of a previously committed full-length recording.
// Source-only: never connect this to Base44 until the durable manifest/chunk
// adapter and its owner-scoped exhaustive pagination are validated on staging.
// No raw samples, provider IDs, hashes or session metadata leave this boundary.
type CompleteRead<T> = { complete: boolean; rows: T[] };
export type RecordingReadbackAdapters = {
  session: () => Promise<CompleteRead<{ id: string; athlete_id: string }>>;
  manifests: () => Promise<CompleteRead<RecordingManifest & { version: number; state: string }>>;
  chunks: () => Promise<CompleteRead<any>>;
};
export type RecordingReadbackResult = {
  state: 'verified_complete' | 'unavailable' | 'blocked';
  reason: string;
  sample_count?: number;
  chunk_count?: number;
  claimed_duration_seconds?: number;
};
const unavailable = (reason:string):RecordingReadbackResult=>({state:'unavailable',reason});
const blocked = (reason:string):RecordingReadbackResult=>({state:'blocked',reason});

export async function readRecordingIntegrity(
  athleteId: string, sessionId: string,
  adapters: RecordingReadbackAdapters | null, cryptoApi?: Crypto,
): Promise<RecordingReadbackResult> {
  if (!athleteId || !sessionId || athleteId.length>256 || sessionId.length>256)
    return blocked('invalid_owner_or_session');
  if (!adapters || typeof adapters.session!=='function' ||
    typeof adapters.manifests!=='function' || typeof adapters.chunks!=='function')
    return unavailable('durable_adapter_not_configured');
  const read = async <T>(fn:()=>Promise<CompleteRead<T>>) => {
    try {
      const result=await fn();
      return result?.complete===true && Array.isArray(result.rows) ? result.rows : null;
    } catch {return null;}
  };
  const parents=await read(adapters.session);
  if (!parents || parents.length!==1 || parents[0]?.id!==sessionId ||
    parents[0]?.athlete_id!==athleteId)
    return blocked('parent_session_not_verified');
  const manifests=await read(adapters.manifests);
  if (!manifests) return unavailable('manifest_read_incomplete');
  if (manifests.length===0) return unavailable('no_committed_manifest');
  if (manifests.length!==1) return blocked('duplicate_manifest');
  const manifest=manifests[0];
  if (manifest.athlete_id!==athleteId || manifest.session_id!==sessionId ||
      manifest.version!==1 || manifest.state!=='complete')
    return blocked('invalid_manifest_scope_or_state');
  if (!Number.isInteger(manifest.chunk_count) || manifest.chunk_count<1 ||
      manifest.chunk_count>96 || !Number.isInteger(manifest.sample_count) ||
      manifest.sample_count<2 || manifest.sample_count>28800)
    return blocked('invalid_manifest_bounds');
  const chunks=await read(adapters.chunks);
  if (!chunks) return unavailable('chunk_read_incomplete');
  if (chunks.length!==manifest.chunk_count) return blocked('missing_or_extra_chunks');
  if (chunks.some(c=>c?.athlete_id!==athleteId || c?.session_id!==sessionId))
    return blocked('foreign_chunk');
  let verified=false;
  try { verified=await verifyRecordingReadback(manifest,chunks,cryptoApi); }
  catch { verified=false; }
  if (!verified) return blocked('recording_digest_or_coverage_mismatch');
  return {
    state:'verified_complete', reason:'full_stream_digest_readback',
    sample_count:manifest.sample_count, chunk_count:manifest.chunk_count,
    claimed_duration_seconds:manifest.last_time_s-manifest.first_time_s,
  };
}

// No adapter is created here: Base44's service-role entity APIs are not
// necessarily atomic nor exhaustive. The caller must prove listAll completeness
// and owner isolation before requesting any valid result.
export async function handleRecordingIntegrity(
  base44:any, req:Request, resolve:((athleteId:string,sessionId:string)=>Promise<RecordingReadbackAdapters|null>)|null,
  cryptoApi?:Crypto,
):Promise<Response> {
  const reply=(obj:unknown,status=200)=>Response.json(obj,{status,headers:{'Cache-Control':'private, no-store'}});
  if (req.method!=='POST') return reply({error:'Method not allowed'},405);
  const user=await base44?.auth?.me?.().catch(()=>null);
  if (!user?.id) return reply({error:'Unauthorized'},401);
  const body=await req.json().catch(()=>null);
  if (!body || typeof body!=='object' || Array.isArray(body) ||
    Object.keys(body).some(k=>k!=='athlete_id'&&k!=='session_id') ||
    typeof body.athlete_id!=='string' || typeof body.session_id!=='string' ||
    body.athlete_id.length>256 || body.session_id.length>256 ||
    !body.athlete_id || !body.session_id) return reply({error:'Invalid request'},400);
  const athlete=await base44?.asServiceRole?.entities?.AthleteProfile?.get?.(body.athlete_id).catch(()=>null);
  if (!athlete || athlete.id!==body.athlete_id || athlete.created_by_id!==user.id)
    return reply({error:'Athlete not found'},404);
  // Fail closed before any recording reads if a backend has not been proven.
  let adapter:RecordingReadbackAdapters|null=null;
  try { adapter=resolve ? await resolve(body.athlete_id,body.session_id) : null; }
  catch { return reply(unavailable('durable_adapter_unavailable'),503); }
  const result=await readRecordingIntegrity(body.athlete_id,body.session_id,adapter,cryptoApi);
  return reply(result,result.state==='verified_complete'?200:503);
}
