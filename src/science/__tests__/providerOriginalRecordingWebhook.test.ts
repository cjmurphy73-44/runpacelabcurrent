// @vitest-environment node
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { handleWorkoutOriginalRecording } from '../../../base44/shared/workoutOriginalRecording';
import { readBoundedProviderFit } from '../../../base44/shared/providerFitDownload';

const day = new Date().toISOString().slice(0,10);
const start = Math.floor(Date.parse(day + 'T10:00:00Z') / 1000);
function originalFit(seconds:number) {
  const definition = [0x40, 0, 0, 20, 0, 3, 253, 4, 0x86, 3, 1, 0x02, 5, 4, 0x86];
  const bytes = new Uint8Array(14 + definition.length + (seconds+1)*10 + 2);
  const v = new DataView(bytes.buffer);
  bytes[0] = 14;
  bytes.set([46,70,73,84],8);
  v.setUint32(4,bytes.length-16,true);
  bytes.set(definition,14);
  for (let i=0;i<=seconds;i++) {
    const offset=14+definition.length+i*10;
    v.setUint32(offset+1,start-631065600+i,true);
    bytes[offset+5] = 145;
    v.setUint32(offset+6,i*350,true);
  }
  return bytes;
}
function fixture() {
  const athlete={id:'athlete-provider-test',created_by_id:'owner-provider-test',
    resting_hr:55,max_heart_rate:190,sex:'female',weight_kg:65,age:35};
  const rows:any[]=[];
  const sessions:any[]=[];
  const archive={
    filter:vi.fn(async (query:any,sort:string,limit:number)=>rows.filter(r=>
      Object.entries(query).every(([key,value])=>r[key]===value))
      .sort((x,y)=>sort==='part_index' ? x.part_index-y.part_index : 0).slice(0,limit)),
    bulkCreate:vi.fn(async (records:any[])=>{rows.push(...records);return records;}),
    create:vi.fn(async (record:any)=>{rows.push(record);return record;}),
    deleteMany:vi.fn(async ()=>[]),
  };
  const workouts={
    filter:vi.fn(async ()=>sessions),
    create:vi.fn(async (row:any)=>{const created={...row,id:'provider-session-'+(sessions.length+1)};sessions.push(created);return created;}),
    get:vi.fn(async (id:string)=>sessions.find(s=>s.id===id)||null),
    update:vi.fn(async (id:string,patch:any)=>{const s=sessions.find(s=>s.id===id);
      if(!s)throw new Error('missing session');Object.assign(s,patch);return s;}),
  };
  const entities={
    WorkoutSession:workouts,
    WorkoutOriginalRecording:archive,
    AthleteProfile:{get:vi.fn(async ()=>athlete)},
    GarminConnection:{filter:vi.fn(async ()=>[]),update:vi.fn(async ()=>({}))},
    CorosConnection:{filter:vi.fn(async ()=>[{id:'coros-connection-test',athlete_id:athlete.id,coros_user_id:'coros-user-test'}]),update:vi.fn(async ()=>({}))},
    WebhookEvent:{filter:vi.fn(async ()=>[]),create:vi.fn(async ()=>({id:'event-1'}))},
  };
  const base44={asServiceRole:{entities},entities:{WorkoutSession:workouts},
    auth:{me:vi.fn(async ()=>({id:athlete.created_by_id}))}};
  return {base44,entities,archive,workouts,athlete,sessions};
}
const bundles:Record<string,string>={};
async function providerWebhook(db:ReturnType<typeof fixture>,body:any,fit:Uint8Array|null,signature='synthetic-hook-secret',provider='garmin', archiveEnabled=true) {
  if(!bundles[provider]) {
    const output=await build({
      entryPoints:[`base44/functions/${provider==='coros'?'corosSync':'garminWebhook'}/entry.ts`],bundle:true,write:false,
      platform:'node',format:'iife',
      plugins:[{
        name:'synthetic-runtime',
        setup(b) {
          b.onResolve({filter:/^npm:@base44\/sdk@/},()=>({path:'sdk',namespace:'stub'}));
          b.onResolve({filter:/^base44:runtime$/},()=>({path:'runtime',namespace:'stub'}));
          b.onResolve({filter:/^npm:fit-file-parser$/},()=>({path:'fit-parser',namespace:'stub'}));
          b.onResolve({filter:/ctlRecalc\.ts$/},()=>({path:'ctl',namespace:'stub'}));
          b.onResolve({filter:/postWorkoutAI\.ts$/},()=>({path:'insights',namespace:'stub'}));
          b.onLoad({filter:/.*/,namespace:'stub'},args=>({
            contents:args.path==='sdk'
              ? 'export function createClientFromRequest(){return globalThis.base44;}'
              : args.path==='fit-parser' ? 'export default class FitParser { parse(){throw new Error("unused FIT parser");} }'
              : args.path==='ctl' ? 'export async function recomputeCTLATLTSB(){return {success:true}}'
              : args.path==='insights' ? 'export function automaticWorkoutInsightsEnabled(){return false};export function runPostWorkoutEvaluation(){}'
              : 'export function waitUntil(){}',
          }));
        },
      }],
    });
    bundles[provider]=output.outputFiles[0].text;
  }
  let handler:any;
  const responseBytes=fit;
  const fetch=vi.fn(async ()=>{
    if(!responseBytes)throw new Error('FIT unavailable');
    return new Response(new Uint8Array(responseBytes),{status:200});
  });
  runInNewContext(bundles[provider],{
    base44:db.base44,Request,Response,TextDecoder,TextEncoder,crypto,atob,btoa,URL,fetch,
    Uint8Array,ArrayBuffer,DataView,
    Deno:{serve:(fn:any)=>{handler=fn;},env:{get:(key:string)=>['GARMIN_WEBHOOK_SECRET','COROS_WEBHOOK_SECRET'].includes(key) ? 'synthetic-hook-secret'
      : archiveEnabled && ['GARMIN_FIT_ARCHIVE_WRITES','COROS_FIT_ARCHIVE_WRITES'].includes(key) ? 'enabled' : ''}},
    console:{log:vi.fn(),warn:vi.fn(),error:vi.fn()},
  });
  const req=new Request('https://trainpacelab.test/functions/garminWebhook',{
    method:'POST',headers:{[provider==='coros'?'x-coros-signature':'x-garmin-signature']:signature},
    body:JSON.stringify(body),
  });
  return {response:await handler(req),fetch};
}
const garminWebhook = (db:ReturnType<typeof fixture>,body:any,fit:Uint8Array|null,signature='synthetic-hook-secret') =>
  providerWebhook(db,body,fit,signature,'garmin');
function payload() {
  return {athlete_id:'athlete-provider-test',activity:{
    fit_file_url:'https://safe-provider.example.com/activity.fit',
    date:day, sport:'running',duration_seconds:4200,distance_km:14.7,
    avg_heart_rate:145,
  }};
}
describe('provider webhook to immutable private recording',()=>{
  it.each([3601,4201,7201])('Garmin %i sample FIT is fully verified and readable from Workout Detail',async samples=>{
    const db=fixture();
    const {response}=await garminWebhook(db,payload(),originalFit(samples-1));
    expect(response.status).toBe(200);
    const report=await response.json();
    expect(report.original_recording_archive).toBe('verified');
    expect(report.original_recording_archive_reason).toBe('original_bytes_and_link_read_back');
    expect(db.sessions[0].streams).toBeUndefined();
    expect(db.sessions[0].load_source).toBe('stream');
    const read=await handleWorkoutOriginalRecording(db.base44 as any,new Request('https://test.example/original',{
      method:'POST',body:JSON.stringify({action:'read',workout_id:db.sessions[0].id}),
    }));
    expect(read.status).toBe(200);
    expect((await read.json()).analysis.coverage.sampleCount).toBe(samples);
  });
  it.each([3601,7201])('COROS %i sample FIT is preserved with provider identity and verified readback',async samples=>{
    const db=fixture();
    const body={coros_user_id:'coros-user-test',activity:{
      fit_file_url:'https://safe-provider.example.com/activity.fit',
      date:day,sport:'running',duration_seconds:samples-1,
      label_id:'123456',sport_type:1,distance_km:((samples-1)*0.0035),
    }};
    const {response}=await providerWebhook(db,body,originalFit(samples-1),'synthetic-hook-secret','coros');
    expect(response.status).toBe(200);
    const report=await response.json();
    expect(report.original_recording_archive).toBe('verified');
    expect(db.sessions).toHaveLength(1);
    expect(db.sessions[0]).toMatchObject({
      source_provider:'coros',provider_activity_id:'1:123456',
      load_source:'stream',original_recording_sha256:report.original_recording_archive === 'verified'
        ? db.sessions[0].original_recording_sha256 : null,
    });
    expect(db.sessions[0].original_recording_sha256).toMatch(/^[0-9a-f]{64}$/);
    const read=await handleWorkoutOriginalRecording(db.base44 as any,new Request('https://test.example/original',{
      method:'POST',body:JSON.stringify({action:'read',workout_id:db.sessions[0].id}),
    }));
    expect(read.status).toBe(200);
    expect((await read.json()).analysis.coverage.sampleCount).toBe(samples);
  });
  it('blocks invalid COROS signatures before downloading a recording',async()=>{
    const db=fixture();
    const {response,fetch}=await providerWebhook(db,{
      coros_user_id:'coros-user-test',
      activity:{date:day,fit_file_url:'https://safe-provider.example.com/activity.fit'},
    },originalFit(3601),'wrong-signature','coros');
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    expect(db.sessions).toHaveLength(0);
  });
  it('keeps distinct same-day Garmin activities separate while deduplicating an exact activity ID',async()=>{
    const db=fixture();
    const first:any=payload();
    first.activity.activityId='garmin-activity-100';
    const second:any=payload();
    second.activity.activityId='garmin-activity-101';
    const bytes=originalFit(3599);
    expect((await garminWebhook(db,first,bytes)).response.status).toBe(200);
    expect((await garminWebhook(db,second,bytes)).response.status).toBe(200);
    expect(db.sessions).toHaveLength(2);
    expect(db.sessions.map(s=>s.provider_activity_id)).toEqual(['garmin-activity-100','garmin-activity-101']);
    const repeat=await garminWebhook(db,first,bytes);
    expect(await repeat.response.json()).toMatchObject({success:true,skipped:true});
    expect(db.sessions).toHaveLength(2);
  });
  it('retains the Garmin workout but reports incomplete archive on storage failure',async()=>{
    const db=fixture();
    db.archive.bulkCreate.mockRejectedValueOnce(new Error('synthetic storage failure'));
    const {response}=await garminWebhook(db,payload(),originalFit(4200));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success:true, original_recording_archive:'unavailable',
      outcome:'saved_recording_incomplete',
    });
    expect(db.sessions).toHaveLength(1);
    expect(db.sessions[0].original_recording_sha256).toBeUndefined();
  });
  it('does not erase the COROS archive failure from connection diagnostics',async()=>{
    const db=fixture();
    db.archive.bulkCreate.mockRejectedValueOnce(new Error('synthetic storage failure'));
    const {response}=await providerWebhook(db,{coros_user_id:'coros-user-test',activity:{
      fit_file_url:'https://safe-provider.example.com/activity.fit',
      date:day,sport:'running',duration_seconds:4200,
      label_id:'23456',sport_type:1,distance_km:14.7,
    }},originalFit(4200),'synthetic-hook-secret','coros');
    expect(response.status).toBe(200);
    expect((await response.json()).outcome).toBe('saved_recording_incomplete');
    expect(db.entities.CorosConnection.update).toHaveBeenCalledWith('coros-connection-test',
      expect.objectContaining({last_error:expect.stringContaining('could not be archived')}));
  });
  it('retains short verified streams inline without claiming an archive',async()=>{
    const db=fixture();
    const {response}=await garminWebhook(db,payload(),originalFit(3599));
    expect(response.status).toBe(200);
    expect((await response.json()).original_recording_archive).toBe('not_required');
    expect(db.sessions[0].streams.length).toBe(3600);
    expect(db.archive.bulkCreate).not.toHaveBeenCalled();
  });
  it('rejects unauthorized webhooks before fetching files or reading athlete data',async()=>{
    const db=fixture();
    const {response,fetch}=await garminWebhook(db,payload(),originalFit(4200),'invalid');
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    expect(db.sessions).toHaveLength(0);
  });
  it('does not read a declared oversized FIT response',async()=>{
    const response=new Response(new Uint8Array(14),{
      headers:{'Content-Length':'2097153'},
    });
    expect(await readBoundedProviderFit(response)).toBeNull();
  });
  it('rejects oversized streamed payloads even without Content-Length',async()=>{
    const bytes=new Uint8Array(2*1024*1024+1);
    expect(await readBoundedProviderFit(new Response(bytes))).toBeNull();
  });
});

it.each(['garmin', 'coros'])('keeps %s workout ingest available without provider archive writes', async provider => {
  const db = fixture();
  const body = provider === 'coros' ? {...payload(), coros_user_id: 'coros-user-test'} : payload();
  const {response} = await providerWebhook(db, body, originalFit(4200), 'synthetic-hook-secret', provider, false);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    original_recording_archive: 'unavailable', original_recording_archive_reason: 'provider_archive_disabled',
  });
  expect(db.sessions).toHaveLength(1);
  expect(db.archive.bulkCreate).not.toHaveBeenCalled();
  expect(db.archive.create).not.toHaveBeenCalled();
  expect(db.sessions[0].original_recording_sha256).toBeUndefined();
});
