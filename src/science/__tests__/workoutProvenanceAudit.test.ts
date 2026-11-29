import { describe, it, expect, vi } from 'vitest';
import { auditWorkoutProvenance } from '../../../base44/shared/workoutProvenanceAudit';
import { buildCombinedAthleteUnderstanding, handleAthleteUnderstanding } from '../../../base44/shared/athleteUnderstanding';
const TODAY='2026-11-29';
const date=(n:number)=>new Date(Date.parse(TODAY+'T00:00:00Z')-n*86400000).toISOString().slice(0,10);
const run=(id:string,n:number,extra:Record<string,any>={})=>({
 id, athlete_id:'athleteA', date:date(n), sport:'running',
 duration_minutes:45, distance_km:8, avg_hr:140, load_source:'summary',
 load_coverage_pct:0, ...extra,
});
describe('provider recording metadata and source audits',()=>{
 it('distinguishes COROS full identity, Garmin, and uploaded FIT rather than guessing',()=>{
   const sha='a'.repeat(64);
   const xs=[
     run('c1',0,{source_provider:'coros',provider_activity_id:'Run:123',source_format:'fit',
       load_source:'stream',load_coverage_pct:95}),
     run('g1',1,{source_provider:'garmin',provider_activity_id:'789',source_format:'webhook'}),
     run('f1',2,{original_recording_sha256:sha,source_format:'fit'}),
   ];
   const e=auditWorkoutProvenance(xs);
   expect(e.counts).toMatchObject({provider_identified:2,file_hash_identified:1,
     hr_stream_coverage_reported:1,summary_estimated:2,collisions:0});
   expect(e.sources).toMatchObject({coros:1,garmin:1,unknown:1});
   expect(JSON.stringify(e)).not.toContain('Run:123');
   expect(JSON.stringify(e)).not.toContain(sha);
 });
 it('flags duplicate provider identity across different session ids',()=>{
   const xs=[
     run('a',0,{source_provider:'coros',provider_activity_id:'Run:123'}),
     run('b',3,{source_provider:'coros',provider_activity_id:'Run:123'}),
   ];
   const e=auditWorkoutProvenance(xs);
   expect(e.conflicting_recording_identity).toBe(true);
   expect(e.counts.collisions).toBe(1);
 });
 it('flags duplicate original FIT hash across different rows',()=>{
   const sha='f'.repeat(64);
   const e=auditWorkoutProvenance([run('a',0,{original_recording_sha256:sha}),
     run('b',3,{original_recording_sha256:sha})]);
   expect(e.counts.collisions).toBe(1);
 });
 it('does not mistake a summary load for verified per-second telemetry',()=>{
   const e=auditWorkoutProvenance([run('a',0,{load_source:'summary',load_coverage_pct:100})]);
   expect(e.counts.hr_stream_coverage_reported).toBe(0);
   expect(e.counts.suspicious_coverage).toBe(1);
 });
 it('classifies missing metadata as unknown, never fabricating provider identity',()=>{
   const e=auditWorkoutProvenance([run('a',0)]);
   expect(e.counts.unknown_origin).toBe(1);
   expect(e.counts.provider_identified).toBe(0);
 });
 it('suppresses longitudinal comparison when duplicate provenance conflicts',()=>{
   const rows:any[]=[0,2,7,9,14,16,21,23,28,30,35,37,42,44,49,51]
     .map((n,i)=>run('r'+i,n,{duration_minutes:n<28?30:60,
       source_provider:'coros',provider_activity_id:'run:'+i}));
   let clean=buildCombinedAthleteUnderstanding(rows,[],TODAY,[]);
   expect(clean.longitudinal_running.recorded_volume_change_percent).toBe(-50);
   rows[1].provider_activity_id=rows[0].provider_activity_id;
   let conflict=buildCombinedAthleteUnderstanding(rows,[],TODAY,[]);
   expect(conflict.workout_provenance.conflicting_recording_identity).toBe(true);
   expect(conflict.longitudinal_running.recorded_volume_change_percent).toBeNull();
   expect(conflict.longitudinal_running.fitness_change).toBe('not_established');
 });
});
describe('owner-scoped HTTP provider provenance evidence',()=>{
  it('requests metadata fields and never returns identifiers or journal records',async()=>{
    const work=vi.fn(async (..._args:any[])=>[run('a',0,{source_provider:'coros',provider_activity_id:'Run:SECRET-123'})]);
    const entities={
      User:{get:vi.fn(async()=>({id:'u',data:{}}))},
      AthleteProfile:{filter:vi.fn(async()=>[{id:'athleteA',created_by_id:'u'}])},
      WorkoutSession:{filter:work},
      DailyMetrics:{filter:vi.fn(async()=>[])},
      CoachMessage:{filter:vi.fn(async()=>[])},
      AthleteHealthJournal:{filter:vi.fn(()=>{throw Error('Not authorized')})},
    };
    const base44={auth:{me:vi.fn(async()=>({id:'u'}))},asServiceRole:{entities}};
    const res=await handleAthleteUnderstanding(base44,new Request('https://test.invalid/api',{method:'POST'}));
    expect(res.status).toBe(200);
    const body=await res.json();
    expect(body.workout_provenance.sources.coros).toBe(1);
    expect(JSON.stringify(body)).not.toContain('Run:SECRET-123');
    expect(work.mock.calls[0][4]).toContain('provider_activity_id');
    expect(entities.AthleteHealthJournal.filter).not.toHaveBeenCalled();
  });
});
