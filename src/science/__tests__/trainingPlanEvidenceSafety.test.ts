import {describe,it,expect,vi} from 'vitest';
import {readTrainingPlanHistory} from '../../../base44/shared/trainingPlanHistory';
import {assessTrainingPlanEvidence} from '../../../base44/shared/trainingPlanEvidence';
const now='2026-11-30';
const date=(age:number)=>new Date(Date.parse(now+'T00:00:00Z')-age*86400000).toISOString().slice(0,10);
const row=(id:number,age:number,extra:Record<string,any>={})=>({
  id:'session-'+id,athlete_id:'a1',date:date(age),sport:'cycling',
  duration_minutes:65,source_provider:'garmin',provider_activity_id:'provider-'+id,...extra,
});
function store(rows:any[]){
  return {filter:vi.fn(async (q:any,order:string,limit:number,offset:number,fields:string[])=>{
    expect(q.athlete_id).toBe('a1');
    expect(q.date.$gte).toBe(date(89));
    expect(q.date.$lte).toBe(now);
    expect(order).toBe('-date');
    expect(fields).toContain('provider_activity_id');
    return rows.slice(offset,offset+limit);
  })};
}
describe('training plan owner-scoped history and evidence policy',()=>{
 it('reads complete 500+ activity histories without silently truncating',async()=>{
   const rows=Array.from({length:526},(_,i)=>row(i,i%70));
   const db=store(rows);
   const data=await readTrainingPlanHistory(db,'a1',now);
   expect(data).toHaveLength(526);
   expect(db.filter.mock.calls.map(c=>c[3])).toEqual([0,250,500]);
 });
 it('rejects foreign athlete records on any page',async()=>{
   const rows=Array.from({length:251},(_,i)=>row(i,0));
   rows[250].athlete_id='foreign';
   await expect(readTrainingPlanHistory(store(rows),'a1',now)).rejects.toThrow('history_unverified_row');
 });
 it('fails closed on malformed page response or too many records',async()=>{
   await expect(readTrainingPlanHistory({filter:async()=>({items:[]})},'a1',now))
     .rejects.toThrow('history_unverified_page');
   const rows=Array.from({length:2000},(_,i)=>row(i,0));
   await expect(readTrainingPlanHistory(store(rows),'a1',now))
     .rejects.toThrow('history_exceeds_limit');
 });
 it('rejects repeated row IDs and future dates',async()=>{
   const duplicate=[row(1,0),row(1,0)];
   await expect(readTrainingPlanHistory(store(duplicate),'a1',now))
     .rejects.toThrow('history_unverified_row');
   await expect(readTrainingPlanHistory(store([row(1,-1)]),'a1',now))
     .rejects.toThrow('history_unverified_row');
 });
 it('derives a conservative, non-prescriptive status from no history',()=>{
   const x=assessTrainingPlanEvidence([],now);
   expect(x).toMatchObject({
     state:'observational_only',baseline:'unverified_history',
     period_comparison:'insufficient_observed_history',
     safety:{fitness_change:'not_established',auto_progression:'not_authorized',
       user_approval_required:true},
   });
   expect(x.baseline_weekly_minutes).toBeNull();
 });
 it('uses only repeated observed weeks, not a single large ride, for personal duration baselines',()=>{
   const records=[0,2,7,9,14,16,21,23,28,30].map((age,i)=>row(i,age));
   const x=assessTrainingPlanEvidence(records,now);
   expect(x.baseline).toBe('observed_history');
   expect(x.baseline_weekly_minutes).toHaveLength(6);
   expect(x.matched_efforts.cycling).toBe('insufficient_evidence');
   expect(JSON.stringify(x)).not.toContain('PRIVATE');
   const one=assessTrainingPlanEvidence([row(1,0,{duration_minutes:300})],now);
   expect(one.baseline).toBe('unverified_history');
 });
 it('passes source-quality counts into plans without treating a file hash as archived proof',()=>{
   const x=assessTrainingPlanEvidence([
     row(1,0,{load_source:'stream',load_coverage_pct:90,
       original_recording_sha256:'b'.repeat(64)}),
     row(2,5,{load_source:'summary',load_coverage_pct:0}),
   ],now);
   expect(x).toMatchObject({recording_evidence:{
     state:'saved_metadata_only',reported_hr_stream_sessions:1,
     estimated_summary_sessions:1,original_file_references:1,
     durable_archive_readback:'not_verified',
   }});
   expect(JSON.stringify(x)).not.toContain('b'.repeat(64));
 });
 it('withholds personal progression from source collisions, missing identity and invalid dates',()=>{
   const records=[0,2,7,9,14,16,21,23].map((age,i)=>row(i,age));
   records[1].provider_activity_id=records[0].provider_activity_id;
   const x=assessTrainingPlanEvidence(records,now);
   expect(x.baseline).toBe('unverified_history');
   expect(x.period_comparison).toBe('withheld');
   expect(x.excluded_records.colliding_recordings).toBeGreaterThan(0);
   expect(assessTrainingPlanEvidence([row(1,0,{date:'2026-02-30'})],now).state).toBe('unavailable');
 });
});