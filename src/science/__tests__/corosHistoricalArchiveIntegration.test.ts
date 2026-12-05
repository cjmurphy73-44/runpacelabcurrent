// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { archiveConfirmedCorosHistory } from '../../../base44/shared/corosHistoricalArchive';
import { handleWorkoutOriginalRecording } from '../../../base44/shared/workoutOriginalRecording';

function fit(samples:number) {
  const definition = [0x40,0,0,20,0,3,253,4,0x86,3,1,0x02,5,4,0x86];
  const bytes = new Uint8Array(14+definition.length+samples*10+2);
  const view = new DataView(bytes.buffer);
  bytes[0]=14;
  bytes.set([46,70,73,84],8);
  view.setUint32(4,bytes.length-16,true);
  for(let i=0;i<samples;i++){
    const offset=14+definition.length+i*10;
    view.setUint32(offset+1,Date.parse('2026-11-20T10:00:00Z')/1000-631065600+i,true);
    bytes[offset+5]=140;
    view.setUint32(offset+6,i*375,true);
  }
  bytes.set(definition,14);
  return bytes;
}
const owner='coros-owner-1', athlete='coros-athlete-1';
const makeSession=(id:string,provider:string)=>({
  id,athlete_id:athlete,created_by_id:owner,date:'2026-11-20',
  source_provider:'coros',provider_activity_id:provider,sport:'running',
  duration_seconds:4200,streams:undefined,
});
const makeCandidate=(provider_activity_id:string,sample_count=4201)=>({
  athlete_id:athlete,owner_user_id:owner,date:'2026-11-20',
  sport:'running',provider_activity_id,bytes:fit(sample_count),sample_count,
});
function fixture(sessions:any[]) {
  const storeRows:any[]=[];
  const store={
    filter:vi.fn(async (query:any,sort:string,limit:number)=>storeRows.filter(row=>
      Object.entries(query).every(([key,value])=>row[key]===value))
      .sort((a,b)=>sort==='part_index'?a.part_index-b.part_index:0).slice(0,limit)),
    bulkCreate:vi.fn(async (rows:any[])=>{storeRows.push(...rows);return rows;}),
    create:vi.fn(async (row:any)=>{storeRows.push(row);return row;}),
    deleteMany:vi.fn(async ()=>[]),
  };
  const workoutStore={
    filter:vi.fn(async (query:any,sort:string,limit:number)=>sessions.filter(row=>
      Object.entries(query).every(([key,value])=>row[key]===value)).slice(0,limit)),
    get:vi.fn(async (id:string)=>sessions.find(s=>s.id===id)||null),
    update:vi.fn(async (id:string,patch:any)=>{const row=sessions.find(s=>s.id===id);
      Object.assign(row,patch);return row;}),
  };
  const base44={
    auth:{me:async()=>({id:owner})},
    asServiceRole:{entities:{
      WorkoutSession:workoutStore,WorkoutOriginalRecording:store,
      AthleteProfile:{get:async()=>({id:athlete,created_by_id:owner})},
    }},
    entities:{WorkoutSession:workoutStore},
  };
  return {deps:{archive:store,workoutStore},base44,store,workoutStore,sessions};
}
async function read(db:ReturnType<typeof fixture>,id:string){
  return handleWorkoutOriginalRecording(db.base44 as any,new Request('https://test.example/original',{
    method:'POST',body:JSON.stringify({action:'read',workout_id:id}),
  }));
}
describe('COROS historical recording exact readback',()=>{
  it.each([3601,7201])('binds %i original samples after exact provider identity verification',async n=>{
    const db=fixture([makeSession('session-1','1:100')]);
    const out=await archiveConfirmedCorosHistory(db.deps,[makeCandidate('1:100',n)]);
    expect(out).toEqual({verified:1,existing_link:0,unavailable:0,deferred:0});
    expect(db.sessions[0].original_recording_sha256).toMatch(/^[0-9a-f]{64}$/);
    const result=await read(db,'session-1');
    expect(result.status).toBe(200);
    expect((await result.json()).analysis.coverage.sampleCount).toBe(n);
  });
  it('archives and rechecks a long original with SDK envelope responses', async () => {
    const db = fixture([makeSession('session-1', '1:100')]);
    const queryArchive = db.store.filter.getMockImplementation()!;
    const queryWorkouts = db.workoutStore.filter.getMockImplementation()!;
    const getWorkout = db.workoutStore.get.getMockImplementation()!;
    db.store.filter.mockImplementation(async (...args) => ({ data: await queryArchive(...args) } as any));
    db.workoutStore.filter.mockImplementation(async (...args) => ({ data: await queryWorkouts(...args) } as any));
    db.workoutStore.get.mockImplementation(async (...args) => ({ data: await getWorkout(...args) }));
    const input = [makeCandidate('1:100', 7201)];
    expect((await archiveConfirmedCorosHistory(db.deps, input)).verified).toBe(1);
    expect((await archiveConfirmedCorosHistory(db.deps, input)).existing_link).toBe(1);
  });
  it('keeps same-day COROS identities separate',async()=>{
    const db=fixture([makeSession('session-a','1:100'),makeSession('session-b','1:101')]);
    const out=await archiveConfirmedCorosHistory(db.deps,[makeCandidate('1:101')]);
    expect(out.verified).toBe(1);
    expect(db.sessions[0].original_recording_sha256).toBeUndefined();
    expect(db.sessions[1].original_recording_sha256).toMatch(/^[a-f0-9]{64}$/);
  });
  it('blocks ambiguous duplicates instead of choosing the first result',async()=>{
    const db=fixture([makeSession('session-a','1:100'),makeSession('session-b','1:100')]);
    expect((await archiveConfirmedCorosHistory(db.deps,[makeCandidate('1:100')])).unavailable).toBe(1);
    expect(db.store.bulkCreate).not.toHaveBeenCalled();
  });
  it('blocks foreign owner and foreign athlete records',async()=>{
    const foreign=makeSession('other','1:100');
    foreign.created_by_id='someone-else';
    const db=fixture([foreign]);
    expect((await archiveConfirmedCorosHistory(db.deps,[makeCandidate('1:100')])).unavailable).toBe(1);
    expect(db.workoutStore.update).not.toHaveBeenCalled();
  });
  it('honours a strict per-sync archive budget and records deferred originals',async()=>{
    const ids=['1:101','1:102','1:103','1:104'];
    const db=fixture(ids.map((id,i)=>makeSession('s'+i,id)));
    const results=await archiveConfirmedCorosHistory(db.deps,ids.map(id=>makeCandidate(id)),2);
    expect(results).toEqual({verified:2,existing_link:0,unavailable:0,deferred:2});
    expect(db.store.create).toHaveBeenCalledTimes(2);
  });
  it('rejects a previously linked hash when its original cannot be read',async()=>{
    const row:any=makeSession('s1','1:101');
    row.original_recording_sha256='f'.repeat(64);
    const db=fixture([row]);
    expect(await archiveConfirmedCorosHistory(db.deps,[makeCandidate('1:101')]))
      .toEqual({verified:0,existing_link:0,unavailable:1,deferred:0});
    expect(db.store.bulkCreate).not.toHaveBeenCalled();
  });
  it('checks recorded bytes on replay without writing a second archive', async () => {
    const db = fixture([makeSession('s1', '1:101')]);
    const incoming = [makeCandidate('1:101', 7201)];
    expect((await archiveConfirmedCorosHistory(db.deps, incoming)).verified).toBe(1);
    expect((await archiveConfirmedCorosHistory(db.deps, incoming)).existing_link).toBe(1);
    expect(db.store.create).toHaveBeenCalledOnce();
    const parts = db.store.filter.mock.calls.filter(([query]) => query.kind === 'part');
    expect(parts.length).toBeGreaterThan(2);
  });
  it('does not archive to a session whose exact provider identity changed after lookup', async () => {
    const old = makeSession('s1', '1:101');
    const db = fixture([old]);
    db.workoutStore.get.mockResolvedValueOnce({ ...old, provider_activity_id: '1:102' });
    expect((await archiveConfirmedCorosHistory(db.deps, [makeCandidate('1:101')])).unavailable).toBe(1);
    expect(db.store.bulkCreate).not.toHaveBeenCalled();
    expect(db.workoutStore.update).not.toHaveBeenCalled();
  });
  it('rejects absent exact provider identity without writing private data',async()=>{
    const db=fixture([makeSession('s1','1:101')]);
    const candidate=makeCandidate('1:102');
    expect((await archiveConfirmedCorosHistory(db.deps,[candidate])).unavailable).toBe(1);
    expect(db.store.bulkCreate).not.toHaveBeenCalled();
  });
});
