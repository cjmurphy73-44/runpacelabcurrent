import {describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformSync} from 'esbuild';

function loadEntrypoint(name:string){
 const source=readFileSync(`base44/functions/${name}/entry.ts`,'utf8');
 const transformed=transformSync(source,{loader:'ts',format:'cjs',target:'es2022'}).code;
 const exports:any={};const module={exports};
 const requireStub=(path:string)=>{
   if(path==='npm:@base44/sdk@0.8.38') return {createClientFromRequest:()=>({auth:{me:async()=>null}})};
   throw Error('Unexpected module '+path);
 };
 runInNewContext(transformed,{module,exports:module.exports,require:requireStub,
   Deno:{serve:vi.fn()},Response,Request,Math,Object,Array,Number,String,JSON,Error});
 return module.exports as any;
}
const api=(payload:any,method='POST')=>new Request('https://example.test/functions/v1/calc',
 {method,headers:{'Content-Type':'application/json'},
 ...(method==='POST'?{body:JSON.stringify(payload)}:{})});
const authed={auth:{me:async()=>({id:'owner-1'})}};
const guest={auth:{me:async()=>null}};
describe('Base44 legacy calculation functions use authed HTTP entrypoints',()=>{
 it('converts Banister to Deno-compatible HTTP without requiring injected SDK context',async()=>{
  const x=loadEntrypoint('calculateBanisterModel');
  expect((await x.handleBanisterHttp(api({dailyTss:100,previousCtl:50,timeConstant:42}),authed)).status).toBe(200);
  const result=await (await x.handleBanisterHttp(api({ctl:60,atl:48}),authed)).json();
  expect(result).toEqual({tsb:12});
  expect((await x.handleBanisterHttp(api({ctl:60,atl:48}),guest)).status).toBe(401);
  expect((await x.handleBanisterHttp(api(null),authed)).status).toBe(400);
  expect((await x.handleBanisterHttp(api({ctl:NaN,atl:48}),authed)).status).toBe(400);
  expect((await x.handleBanisterHttp(api({ctl:60},'GET'),authed)).status).toBe(405);
 });
 it('rejects oversized or invalid Banister timeline and retains deterministic TRIMP maths',async()=>{
  const x=loadEntrypoint('calculateBanisterModel');
  expect((await x.handleBanisterHttp(api({inputs:Array.from({length:3661},(_,i)=>({date:'2026-11-29',tss:i}))}),authed)).status).toBe(400);
  expect((await x.handleBanisterHttp(api({inputs:[{date:'bad',tss:100}]}),authed)).status).toBe(400);
  const response=await x.handleBanisterHttp(api({durationMinutes:60,avgHr:160,
    restHr:50,maxHr:190,sex:'male'}),authed);
  expect(response.status).toBe(200);
  expect((await response.json()).trimp).toBeGreaterThan(0);
 });
 it('converts EWMA endpoint to authed HTTP while preserving CTL/ATL calculation',async()=>{
  const x=loadEntrypoint('calculateTrainingLoad');
  const response=await x.handleTrainingLoadHttp(api({dailyTSS:100,previousCTL:50}),authed);
  expect(response.status).toBe(200);
  const result=await response.json();
  expect(result.ctl).toBeGreaterThan(50);
  expect(result.ctl).toBeLessThan(100);
  const atl=await (await x.handleTrainingLoadHttp(
    api({dailyTSS:100,previousATL:40}),authed)).json();
  expect(atl.atl).toBeGreaterThan(40);
  expect(atl.ctl).toBeUndefined();
  const combined=await (await x.handleTrainingLoadHttp(
    api({dailyTSS:100,previousCTL:50,previousATL:40}),authed)).json();
  expect(combined.ctl).toBeGreaterThan(50);
  expect(combined.atl).toBeGreaterThan(40);
  expect(combined.tsb).toBeCloseTo(combined.ctl-combined.atl,6);
  expect((await x.handleTrainingLoadHttp(api({dailyTSS:100}),authed)).status).toBe(400);
  expect((await x.handleTrainingLoadHttp(api({dailyTSSHistory:[10,20]}),authed)).status).toBe(400);
  expect((await x.handleTrainingLoadHttp(api({dailyTSS:100}),guest)).status).toBe(401);
  expect((await x.handleTrainingLoadHttp(api({dailyTSSHistory:[100,-2]}),authed)).status).toBe(400);
  expect((await x.handleTrainingLoadHttp(api({dailyTSS:100,ctlTauDays:0}),authed)).status).toBe(400);
  expect((await x.handleTrainingLoadHttp(api({dailyTSSHistory:Array(3661).fill(1)}),authed)).status).toBe(400);
  expect((await x.handleTrainingLoadHttp(api({dailyTSS:100},'GET'),authed)).status).toBe(405);
 });
});
