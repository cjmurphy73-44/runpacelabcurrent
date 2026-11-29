import { describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { planRecordingChunks } from '../../../base44/shared/recordingChunks';
import { prepareRecordingManifest } from '../../../base44/shared/recordingChunkManifest';
import { readRecordingIntegrity, handleRecordingIntegrity } from '../../../base44/shared/recordingReadbackAudit';
import type { RecordingReadbackAdapters } from '../../../base44/shared/recordingReadbackAudit';

const cryptoApi=webcrypto as unknown as Crypto;
async function fixture(count:number) {
  const samples=Array.from({length:count},(_,time)=>({
    time,heart_rate:125+time%25,power:time%11===0?0:210,altitude:15,
    distance:time*2.2,cadence:81,
  }));
  const plan=planRecordingChunks(samples);
  if (!plan.ok) throw Error('Fixture budget invalid');
  const prepared=await prepareRecordingManifest('athlete-A','workout-A',plan.chunks,cryptoApi);
  if (!prepared) throw Error('Manifest failed');
  const session=vi.fn(async()=>({complete:true,rows:[{id:'workout-A',athlete_id:'athlete-A'}]}));
  const manifests=vi.fn(async()=>({complete:true,rows:[{...prepared.manifest,version:1,state:'complete'}]}));
  const chunks=vi.fn(async()=>({complete:true,rows:JSON.parse(JSON.stringify(prepared.rows))}));
  const adapters={session,manifests,chunks} as unknown as RecordingReadbackAdapters;
  return {adapters,session,manifests,chunks,prepared};
}
describe('complete durable recording readback evidence',()=>{
  for (const count of [3600,3601,7201]) {
    it(`verifies all ${count} samples, not an inline first-hour prefix`,async()=>{
      const x=await fixture(count);
      const result=await readRecordingIntegrity('athlete-A','workout-A',x.adapters,cryptoApi);
      expect(result).toMatchObject({state:'verified_complete',sample_count:count,
        chunk_count:Math.ceil(count/300)});
      expect(result.claimed_duration_seconds).toBe(count-1);
    });
  }
  it('rejects unsupported >8h bounded recording instead of truncating',()=>{
    const samples=Array.from({length:28801},(_,time)=>({time,heart_rate:140}));
    const result=planRecordingChunks(samples);
    expect(result).toMatchObject({ok:false,reason:'exceeds_chunk_budget'});
  });
  it('refuses incomplete manifest and chunks pagination even when rows appear complete',async()=>{
    const x=await fixture(3601);
    x.manifests.mockResolvedValueOnce({complete:false,rows:[{...x.prepared.manifest,version:1,state:'complete'}]});
    expect((await readRecordingIntegrity('athlete-A','workout-A',x.adapters,cryptoApi)).reason)
      .toBe('manifest_read_incomplete');
    const y=await fixture(3601);
    y.chunks.mockResolvedValueOnce({complete:false,rows:y.prepared.rows});
    expect((await readRecordingIntegrity('athlete-A','workout-A',y.adapters,cryptoApi)).reason)
      .toBe('chunk_read_incomplete');
  });
  it('rejects missing chunk, duplicate index, foreign scope and sample corruption',async()=>{
    for (const fault of ['missing','duplicate','foreign','tamper']) {
      const x=await fixture(3601);
      const rows=JSON.parse(JSON.stringify(x.prepared.rows));
      if (fault==='missing') rows.pop();
      if (fault==='duplicate') rows[1].chunk_index=0;
      if (fault==='foreign') rows[1].athlete_id='athlete-B';
      if (fault==='tamper') rows[1].samples[2].heart_rate=189;
      x.chunks.mockResolvedValueOnce({complete:true,rows});
      const res=await readRecordingIntegrity('athlete-A','workout-A',x.adapters,cryptoApi);
      expect(res.state).toBe('blocked');
      expect(JSON.stringify(res)).not.toContain('athlete-B');
    }
  });
  it('rejects duplicate committed manifests and parent-session mismatch',async()=>{
    const x=await fixture(7201);
    x.manifests.mockResolvedValueOnce({complete:true,rows:[
      {...x.prepared.manifest,version:1,state:'complete'},
      {...x.prepared.manifest,version:1,state:'complete'},
    ]});
    expect((await readRecordingIntegrity('athlete-A','workout-A',x.adapters,cryptoApi)).reason)
      .toBe('duplicate_manifest');
    const y=await fixture(7201);
    y.session.mockResolvedValueOnce({complete:true,rows:[{id:'workout-A',athlete_id:'athlete-B'}]});
    expect((await readRecordingIntegrity('athlete-A','workout-A',y.adapters,cryptoApi)).reason)
      .toBe('parent_session_not_verified');
  });
  it('does not call any storage source without configured adapter',async()=>{
    expect(await readRecordingIntegrity('athlete-A','workout-A',null,cryptoApi)).toEqual({
      state:'unavailable',reason:'durable_adapter_not_configured',
    });
  });
});
describe('authenticated read-only recording HTTP boundary',()=>{
  const request=(body:unknown)=>new Request('https://test.invalid/readback',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const base44=(user:string|null,owner='owner-A')=>({
    auth:{me:vi.fn(async()=>user?{id:user}:null)},
    asServiceRole:{entities:{AthleteProfile:{
      get:vi.fn(async()=>({id:'athlete-A',created_by_id:owner})),
    }}},
  });
  it('refuses anonymous, foreign and coach users before storage resolution',async()=>{
    const x=await fixture(3601);
    const resolve=vi.fn(async()=>x.adapters);
    const a=await handleRecordingIntegrity(base44(null),request({athlete_id:'athlete-A',session_id:'workout-A'}),resolve,cryptoApi);
    expect(a.status).toBe(401);
    for(const identity of ['foreign','coach']) {
      const res=await handleRecordingIntegrity(base44(identity),request({
        athlete_id:'athlete-A',session_id:'workout-A',
      }),resolve,cryptoApi);
      expect(res.status).toBe(404);
    }
    expect(resolve).not.toHaveBeenCalled();
    expect(x.chunks).not.toHaveBeenCalled();
  });
  it('rejects client-controlled records, raw streams and unexpected scope fields',async()=>{
    const resolve=vi.fn();
    const res=await handleRecordingIntegrity(base44('owner-A'),request({
      athlete_id:'athlete-A',session_id:'workout-A',samples:[{time:1}],
    }),resolve,cryptoApi);
    expect(res.status).toBe(400);
    expect(resolve).not.toHaveBeenCalled();
  });
  it('owner can verify a complete recording without returning raw samples',async()=>{
    const x=await fixture(3601);
    const res=await handleRecordingIntegrity(base44('owner-A'),request({
      athlete_id:'athlete-A',session_id:'workout-A',
    }),async()=>x.adapters,cryptoApi);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const result=await res.json();
    expect(result).toMatchObject({state:'verified_complete',sample_count:3601,chunk_count:13});
    expect(JSON.stringify(result)).not.toContain('recording_sha256');
    expect(JSON.stringify(result)).not.toContain('heart_rate');
  });
  it('without a trusted durable adapter, returns 503 and no claims',async()=>{
    const res=await handleRecordingIntegrity(base44('owner-A'),request({
      athlete_id:'athlete-A',session_id:'workout-A',
    }),null,cryptoApi);
    expect(res.status).toBe(503);
    expect((await res.json()).state).toBe('unavailable');
  });
});
