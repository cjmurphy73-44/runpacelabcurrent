// @vitest-environment node
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { createHmac, webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

let bundle:string|null=null;
async function webhook(body:any,signature?:string,secret='private-test-secret',url='https://test.example/functions/workoutWebhook',apiKey?:string) {
  if(!bundle){
    const built=await build({
      entryPoints:['base44/functions/workoutWebhook/entry.ts'],
      bundle:true,format:'iife',platform:'node',write:false,
      plugins:[{name:'mock-runtime',setup(b){
        b.onResolve({filter:/^npm:@base44\/sdk@/},()=>({path:'sdk',namespace:'mock'}));
        b.onResolve({filter:/^base44:runtime$/},()=>({path:'runtime',namespace:'mock'}));
        b.onResolve({filter:/^npm:fit-file-parser$/},()=>({path:'fit',namespace:'mock'}));
        b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:
          args.path==='sdk'?'export function createClientFromRequest(){return globalThis.base44;}':
          args.path==='fit'?'export default class FitParser {}':
          'export function waitUntil(){}',
        }));
      }}],
    });
    bundle=built.outputFiles[0].text;
  }
  let handler:any;
  const profiles=vi.fn(async()=>[]);
  const client={asServiceRole:{entities:{AthleteProfile:{filter:profiles}}}};
  const fetch=vi.fn(async()=>{throw new Error('No outbound network allowed in test');});
  runInNewContext(bundle,{
    base44:client,Request,Response,URL,URLSearchParams,
    TextEncoder,TextDecoder,crypto:webcrypto,Uint8Array,ArrayBuffer,DataView,
    atob,btoa,fetch,AbortSignal,
    Deno:{serve:(fn:any)=>{handler=fn;},env:{get:(key:string)=>key==='STRAVA_CLIENT_SECRET'?secret:''}},
    console:{warn:vi.fn(),error:vi.fn(),log:vi.fn()},
  });
  const raw=JSON.stringify(body);
  const header=signature==='valid'
    ? 't='+Math.floor(Date.now()/1000)+',v1='+createHmac('sha256',secret)
      .update(Math.floor(Date.now()/1000)+'.'+raw).digest('hex')
    :signature;
  const response=await handler(new Request(url,{
    method:'POST',body:raw,headers:{...(header?{'x-strava-signature':header}:{}),...(apiKey?{'x-api-key':apiKey}:{})},
  }));
  return {response,profiles,fetch};
}
const stravaEvent={object_type:'activity',object_id:123456,
  aspect_type:'create',owner_id:55555,event_time:12345};
describe('public workout webhook does not accept spoofed Strava notifications',()=>{
  it('blocks anonymous unsigned event before reading athlete connections or making provider calls',async()=>{
    const r=await webhook(stravaEvent);
    expect(r.response.status).toBe(401);
    expect(r.profiles).not.toHaveBeenCalled();
    expect(r.fetch).not.toHaveBeenCalled();
  });
  it('rejects API keys placed in a URL even when a header key is present',async()=>{
    const r=await webhook({date:'2026-11-30',sport:'running',duration_seconds:1800},undefined,
      'private-test-secret','https://test.example/functions/workoutWebhook?key=leaked-secret','header-secret');
    expect(r.response.status).toBe(400);
    expect(r.profiles).not.toHaveBeenCalled();
    expect(r.fetch).not.toHaveBeenCalled();
  });
  it('blocks invalid signature without touching data',async()=>{
    const r=await webhook(stravaEvent,'t=123,v1=00000000');
    expect(r.response.status).toBe(401);
    expect(r.profiles).not.toHaveBeenCalled();
    expect(r.fetch).not.toHaveBeenCalled();
  });
});
