import { describe, expect, it, vi } from 'vitest';
import { handleAthleteHealthJournal } from '../../../base44/shared/athleteHealthJournal';
const request=(payload:any)=>new Request('https://test.invalid/journal',{method:'POST',
 headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
function fixture(options:{owner?:boolean;consent?:boolean;rows?:any[];persistDelete?:boolean}={}) {
 const original=options.rows||[{id:'h1',athlete_id:'a',date:'2026-11-21',
    flow:'light',notes:'STRICTLY-PRIVATE-HEALTH-DETAILS'}];
 let rows=[...original], consent=options.consent===false?null:
    {id:'c1',athlete_id:'a',enabled:true};
 const entries={
   filter:vi.fn(async(_filter:any,_order:any,limit:number,offset=0)=> rows.slice(offset,offset+limit)),
   delete:vi.fn(async(id:string)=>{if(options.persistDelete!==false) rows=rows.filter(x=>x.id!==id); return {} }),
   upsert:vi.fn(async()=>({created:1,updated:0})),
 };
 const consents={
   filter:vi.fn(async()=>consent?[consent]:[]),
   delete:vi.fn(async()=>{consent=null;return {}}),
   upsert:vi.fn(async()=>({created:0,updated:1})),
 };
 const entities={
   User:{get:vi.fn(async()=>({id:'u',data:{}}))},
   AthleteProfile:{filter:vi.fn(async()=>[{id:'a',created_by_id:options.owner===false?'foreign':'u'}])},
   AthleteHealthJournal:entries,AthleteHealthConsent:consents,
 };
 return {base44:{auth:{me:vi.fn(async()=>({id:'u'}))},asServiceRole:{entities}},
  entries,consents,getRows:()=>rows};
}
describe('privacy retention and data rights with collection disabled',()=>{
  it('still exports existing owned diary while disabled, with no-store and complete evidence',async()=>{
    const f=fixture();
    const res=await handleAthleteHealthJournal(f.base44,request({action:'export'}),false);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body=await res.json();
    expect(body).toMatchObject({complete:true,coach_access:false,ai_access:false});
    expect(body.entries[0].notes).toBe('STRICTLY-PRIVATE-HEALTH-DETAILS');
    expect(f.entries.upsert).not.toHaveBeenCalled();
  });
  it('never allows new consent or diary collection while disabled',async()=>{
    const f=fixture();
    for(const p of [{action:'enable',acknowledged:true},
      {action:'save',entry:{date:'2026-11-20',flow:'light'}},
      {action:'insights'}]){
      const res=await handleAthleteHealthJournal(f.base44,request(p),false);
      expect(res.status).toBe(503);
    }
    expect(f.entries.upsert).not.toHaveBeenCalled();
    expect(f.consents.upsert).not.toHaveBeenCalled();
  });
  it('blocks foreign coach or athlete before reading private consent and journal',async()=>{
    const f=fixture({owner:false});
    const res=await handleAthleteHealthJournal(f.base44,request({action:'export'}),false);
    expect(res.status).toBe(404);
    expect(f.entries.filter).not.toHaveBeenCalled();
    expect(f.consents.filter).not.toHaveBeenCalled();
  });
  it('does not export foreign rows or their private notes',async()=>{
    const f=fixture({rows:[{id:'foreign',athlete_id:'other',date:'2026-11-21',
      notes:'FOREIGN-DIARY-SECRET'}]});
    const res=await handleAthleteHealthJournal(f.base44,request({action:'export'}),false);
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain('FOREIGN-DIARY-SECRET');
  });
  it('rejects a truncated journal export rather than claiming completeness',async()=>{
    const f=fixture({rows:Array.from({length:5000},(_,i)=>({
      id:'h'+i,athlete_id:'a',date:'2026-11-21',notes:'entry '+i,
    }))});
    const res=await handleAthleteHealthJournal(f.base44,request({action:'export'}),false);
    expect(res.status).toBe(409);
    expect((await res.json()).complete).not.toBe(true);
  });
  it('requires DELETE confirmation even when journal is disabled',async()=>{
    const f=fixture();
    const res=await handleAthleteHealthJournal(f.base44,request({action:'erase_all'}),false);
    expect(res.status).toBe(400);
    expect(f.entries.delete).not.toHaveBeenCalled();
  });
  it('verifies the full active journal is empty before removing consent',async()=>{
    const f=fixture();
    const res=await handleAthleteHealthJournal(f.base44,
      request({action:'erase_all',confirm:'DELETE'}),false);
    expect(res.status).toBe(200);
    const body=await res.json();
    expect(body).toMatchObject({removed_from_active_journal:true,permanent_erasure_verified:false});
    expect(f.getRows()).toHaveLength(0);
    expect(f.consents.delete).toHaveBeenCalledWith('c1');
  });
  it('fails closed when deletion is acknowledged but rows remain',async()=>{
    const f=fixture({persistDelete:false});
    const res=await handleAthleteHealthJournal(f.base44,
      request({action:'erase_all',confirm:'DELETE'}),false);
    expect(res.status).toBe(503);
    expect(f.consents.delete).not.toHaveBeenCalled();
    expect(f.getRows()).toHaveLength(1);
  });
  it('does not mistake an empty active store for verified permanent erasure',async()=>{
    const f=fixture();
    const res=await handleAthleteHealthJournal(f.base44,
      request({action:'erase_all',confirm:'DELETE'}),false);
    expect((await res.json()).permanent_erasure_verified).toBe(false);
  });
  it('verifies a single day is absent after deletion while collection is disabled',async()=>{
    const f=fixture();
    const res=await handleAthleteHealthJournal(f.base44,
      request({action:'delete_day',date:'2026-11-21'}),false);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      deleted:true,removed_from_active_journal:true,permanent_erasure_verified:false,
    });
    expect(f.getRows()).toHaveLength(0);
  });
  it('refuses a falsely acknowledged single-day deletion',async()=>{
    const f=fixture({persistDelete:false});
    const res=await handleAthleteHealthJournal(f.base44,
      request({action:'delete_day',date:'2026-11-21'}),false);
    expect(res.status).toBe(503);
    expect(f.getRows()).toHaveLength(1);
  });

});
