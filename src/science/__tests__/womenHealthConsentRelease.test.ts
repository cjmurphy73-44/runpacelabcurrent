import {describe,it,expect,vi} from 'vitest';
import {handleAthleteHealthJournal} from '../../../base44/shared/athleteHealthJournal';
function req(data:any,method='POST'){return new Request('https://unit.test/private-journal',{
  method,headers:{'content-type':'application/json'},
  body:method==='POST'?JSON.stringify(data):undefined,
});}
const journalDate='2026-11-27';
function scenario({userId='owner',profileOwner='owner',persist=true}:{
 userId?:string;profileOwner?:string;persist?:boolean
}={}){
 let consents:any[]=[];let entries:any[]=[];
 const consentStore={
  filter:vi.fn(async(q:any)=>consents.filter(c=>c.athlete_id===q.athlete_id)),
  upsert:vi.fn(async(rows:any[])=>{if(persist)consents=rows.map((r:any)=>({...r,id:'consent1'}));return {created:1};}),
  delete:vi.fn(async(id:string)=>{if(persist)consents=consents.filter(c=>c.id!==id);}),
 };
 const rowStore={
  filter:vi.fn(async(q:any,_sort:any,limit:number,offset=0)=>entries.filter(r=>
     r.athlete_id===q.athlete_id && (!q.date || r.date===q.date)).slice(offset,offset+limit)),
  upsert:vi.fn(async(rows:any[])=>{if(persist)for(const r of rows){
    entries=entries.filter(x=>!(x.athlete_id===r.athlete_id&&x.date===r.date));
    entries.push({...r,id:'row'+entries.length});
   }return {created:1};}),
  delete:vi.fn(async(id:string)=>{if(persist)entries=entries.filter(r=>r.id!==id);}),
 };
 const f={auth:{me:vi.fn(async()=>userId?{id:userId}:null)},
  asServiceRole:{entities:{
    User:{get:vi.fn(async()=>({id:userId}))},
    AthleteProfile:{filter:vi.fn(async()=>[{id:'athlete-one',created_by_id:profileOwner}])},
    AthleteHealthConsent:consentStore,AthleteHealthJournal:rowStore,
  }}};
 return {f,consentStore,rowStore,getConsents:()=>consents,getEntries:()=>entries};
}
const call=(f:any,body:any,enabled=true)=>handleAthleteHealthJournal(f,req(body),enabled);
describe('optional health journal: end-to-end privacy, consent and data rights',()=>{
 it('never reads journal for anonymous or foreign profile users',async()=>{
   for(const options of [{userId:''},{userId:'coach',profileOwner:'owner'}]){
     const s=scenario(options);
     const r=await call(s.f,{action:'list'});
     expect(r.status).toBe(options.userId?404:401);
     expect(s.rowStore.filter).not.toHaveBeenCalled();
     expect(s.consentStore.filter).not.toHaveBeenCalled();
   }
 });
 it('checks the opted-in athlete connection without calling a cycle data tool', async () => {
   const s = scenario();
   const connection = { athlete_id: 'athlete-one', status: 'connected',
     access_token: 'fixture-token', token_expires_at: new Date(Date.now() + 3600000).toISOString() };
   const connectionFilter = vi.fn(async () => ({ data: [connection] }));
   Object.assign(s.f.asServiceRole.entities, { CorosConnection: { filter: connectionFilter } });
   const fetcher = vi.fn(async (_url: string, request: RequestInit) => {
     const body = JSON.parse(String(request.body));
     if (body.method === 'initialize') return Response.json({ result: {} });
     if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
     if (body.method === 'tools/list') {
       return Response.json({ result: body.params.cursor
         ? { tools: [{ name: 'queryMenstruationCycles' }] }
         : { tools: [], nextCursor: 'second-page' } });
     }
     throw new Error('Unexpected provider call');
   });
   vi.stubGlobal('fetch', fetcher);
   try {
     const input = { action: 'coros_access', acknowledged: true };
     expect((await call(s.f, input)).status).toBe(403);
     expect(fetcher).not.toHaveBeenCalled();
     await call(s.f, { action: 'enable', acknowledged: true });
     expect((await call(s.f, { action: 'coros_access' })).status).toBe(400);
     expect(fetcher).not.toHaveBeenCalled();
     const response = await call(s.f, input);
     expect(response.status).toBe(200);
     expect(response.headers.get('Cache-Control')).toBe('private, no-store');
     expect(await response.json()).toEqual({ connection_state: 'tool_available' });
     expect(fetcher.mock.calls.map(([, request]) => JSON.parse(String(request.body)).method))
       .toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/list']);
     expect(s.rowStore.upsert).not.toHaveBeenCalled();
     connection.athlete_id = 'foreign';
     expect((await call(s.f, input)).status).toBe(503);
     expect(fetcher).toHaveBeenCalledTimes(4);
   } finally {
     vi.unstubAllGlobals();
   }
 });
 it('does not enable without explicit consent',async()=>{
   const s=scenario();
   const r=await call(s.f,{action:'enable',acknowledged:false});
   expect(r.status).toBe(400);
   expect(s.consentStore.upsert).not.toHaveBeenCalled();
 });
 it('persists consent, records a self-report, returns private insights and a complete export',async()=>{
   const s=scenario();
   const enable=await call(s.f,{action:'enable',acknowledged:true});
   expect(enable.status).toBe(200);
   expect(await enable.json()).toMatchObject({enabled:true,coach_access:false,ai_access:false});
   const saved=await call(s.f,{action:'save',entry:{
     date:journalDate,period_started:true,flow:'light',symptoms:['cramps'],
     symptom_severity:2,energy:3,notes:'PRIVATE-SYMP-123',
   }});
   expect(saved.status).toBe(200);
   expect(s.getEntries()).toHaveLength(1);
   const list=await call(s.f,{action:'list'});
   expect(await list.json()).toMatchObject({entries:[{notes:'PRIVATE-SYMP-123'}]});
   const insights=await call(s.f,{action:'insights'});
   expect(insights.status).toBe(200);
   const summary=await insights.json();
   expect(summary).toMatchObject({coach_access:false,ai_access:false});
   expect(JSON.stringify(summary)).not.toContain('PRIVATE-SYMP-123');
   const exported=await call(s.f,{action:'export'});
   const body=await exported.json();
   expect(body).toMatchObject({complete:true,entries:[{notes:'PRIVATE-SYMP-123'}]});
   expect(exported.headers.get('cache-control')).toBe('private, no-store');
 });
 it('refuses consent when the platform acknowledges a write without readback',async()=>{
   const s=scenario({persist:false});
   const res=await call(s.f,{action:'enable',acknowledged:true});
   expect(res.status).toBe(503);
   expect(s.getConsents()).toHaveLength(0);
 });
 it('refuses a health entry with fake persisted acknowledgement',async()=>{
   const s=scenario();
   expect((await call(s.f,{action:'enable',acknowledged:true})).status).toBe(200);
   s.rowStore.upsert.mockImplementationOnce(async()=>({created:1}));
   const save=await call(s.f,{action:'save',entry:{date:journalDate,energy:2}});
   expect(save.status).toBe(503);
   expect(s.getEntries()).toHaveLength(0);
 });
 it('fails invalid, duplicated, unexpected fields and too-long private notes',async()=>{
   const s=scenario();
   await call(s.f,{action:'enable',acknowledged:true});
   for(const entry of [{date:journalDate,energy:8},{date:journalDate,notes:'A'.repeat(501)},
     {date:journalDate,symptoms:['fatigue','fatigue']},
     {date:journalDate,doctor_diagnosis:'SECRET'},{}]){
     const r=await call(s.f,{action:'save',entry});
     expect(r.status).toBe(400);
   }
   expect(s.rowStore.upsert).not.toHaveBeenCalled();
 });
 it('deletes one diary day, then removes all records and consent when explicitly withdrawn',async()=>{
   const s=scenario();
   await call(s.f,{action:'enable',acknowledged:true});
   await call(s.f,{action:'save',entry:{date:journalDate,energy:3}});
   await call(s.f,{action:'save',entry:{date:'2026-11-26',energy:2}});
   const deleted=await call(s.f,{action:'delete_day',date:journalDate});
   expect(deleted.status).toBe(200);
   expect(await deleted.json()).toMatchObject({permanent_erasure_verified:false});
   expect(s.getEntries()).toHaveLength(1);
   expect((await call(s.f,{action:'erase_all',confirm:'NO'})).status).toBe(400);
   const wiped=await call(s.f,{action:'erase_all',confirm:'DELETE'});
   expect(wiped.status).toBe(200);
   expect(await wiped.json()).toMatchObject({
     removed_from_active_journal:true,permanent_erasure_verified:false,enabled:false,
   });
   expect(s.getEntries()).toHaveLength(0);
   expect(s.getConsents()).toHaveLength(0);
   expect((await call(s.f,{action:'save',entry:{date:journalDate,energy:1}})).status).toBe(403);
 });
 it('never claims consent withdrawal if the database did not remove the consent row',async()=>{
   const s=scenario();
   await call(s.f,{action:'enable',acknowledged:true});
   await call(s.f,{action:'save',entry:{date:journalDate,energy:2}});
   s.consentStore.delete.mockImplementationOnce(async()=>{});
   const result=await call(s.f,{action:'erase_all',confirm:'DELETE'});
   expect(result.status).toBe(503);
   expect(s.getEntries()).toHaveLength(0);
   expect(s.getConsents()).toHaveLength(1);
 });
 it('allows owners to export and delete old entries even when collection is disabled',async()=>{
   const s=scenario();
   await call(s.f,{action:'enable',acknowledged:true});
   await call(s.f,{action:'save',entry:{date:journalDate,flow:'medium'}});
   expect((await call(s.f,{action:'export'},false)).status).toBe(200);
   expect((await call(s.f,{action:'erase_all',confirm:'DELETE'},false)).status).toBe(200);
   expect((await call(s.f,{action:'save',entry:{date:journalDate,energy:3}},false)).status).toBe(503);
 });
});
