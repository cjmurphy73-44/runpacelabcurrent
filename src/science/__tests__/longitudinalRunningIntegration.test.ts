import { describe, expect, it, vi } from 'vitest';
import { longitudinalRunningResponse, classifyCoachingInterruption } from '../../../base44/shared/longitudinalRunning';
import { buildCombinedAthleteUnderstanding, handleAthleteUnderstanding } from '../../../base44/shared/athleteUnderstanding';

const TODAY='2026-11-29', day=(n:number)=>new Date(Date.parse(TODAY+'T00:00:00Z')-n*86400000).toISOString().slice(0,10);
const run=(id:string,days:number,extras:Record<string,unknown>={})=>({
 id,date:day(days),athlete_id:'a',sport:'running',duration_minutes:45,
 distance_km:8,avg_hr:145,load_source:'summary',...extras,
});
describe('eight-week longitudinal running and provenance',()=>{
  it('requires repeatable coverage across independent weekly buckets',()=>{
    const xs=[0,7,14,21,28,35,42,49].map((n,i)=>run('w'+i,n));
    const result=longitudinalRunningResponse(xs,TODAY,{state:'no_recent_restriction_mention'});
    expect(result.state).toBe('observational_only');
    expect(result.recorded_volume_change_percent).toBeNull();
    expect(result.summary).toBe('insufficient_observed_history');
    expect(result.fitness_change).toBe('not_established');
  });
  it('detects observed volume change, preserving all eight weeks and uncertainty',()=>{
    const xs=[0,2,7,9,14,16,21,23,28,30,35,37,42,44,49,51]
      .map((n,i)=>run('w'+i,n,n<28?{duration_minutes:30}:{duration_minutes:60}));
    const result=longitudinalRunningResponse(xs,TODAY,{state:'no_recent_restriction_mention'});
    expect(result.weeks).toHaveLength(8);
    expect(result.recorded_volume_change_percent).toBe(-50);
    expect(result.summary).toBe('recorded_running_volume_lower');
    expect(result.fitness_change).toBe('not_established');
    expect(result.weeks[0].unobserved_days).toBe(5);
  });
  it('does not upgrade summary-only telemetry to verified stream comparisons',()=>{
    const xs=[0,2,6,30,35,40].map((n,i)=>run('w'+i,n,{load_source:'summary',load_coverage_pct:100}));
    const result=longitudinalRunningResponse(xs,TODAY,{state:'no_recent_restriction_mention'});
    expect(result.matched_effort.state).toBe('insufficient_comparable_sessions');
    expect(result.weeks[0].stream_verified_sessions).toBe(0);
  });
  it('marks incomplete history and unknown coach source as noncomparable',()=>{
    const xs=[0,2,7,9,14,16,21,23,28,30,35,37,42,44,49,51]
      .map((n,i)=>run('w'+i,n));
    const result=longitudinalRunningResponse(xs,TODAY,{state:'context_unavailable'},
      {historyComplete:false,coachSourceComplete:false});
    expect(result.recorded_volume_change_percent).toBeNull();
    expect(result.continuity.history_complete).toBe(false);
  });
  it('only returns coarse interruption context, not coach notes or diagnoses',()=>{
    const x=classifyCoachingInterruption([{created_date:day(3)+'T12:00:00Z',message_type:'coach',
      content_text:'No running during injury rehab. PRIVATE-HEALTH-HISTORY'}],TODAY);
    expect(x.state).toBe('possible_interruption_context');
    expect(JSON.stringify(x)).not.toContain('PRIVATE-HEALTH-HISTORY');
    const combined=buildCombinedAthleteUnderstanding([run('a',0)],[],TODAY,[
      {created_date:day(3)+'T12:00:00Z',message_type:'coach',
       content_text:'No running during injury rehab. PRIVATE-HEALTH-HISTORY'}]);
    expect(combined.longitudinal_running.interruption_context).toBe('possible_interruption_context');
    expect(JSON.stringify(combined)).not.toContain('PRIVATE-HEALTH-HISTORY');
  });
  it('rejects invalid dates and duplicates instead of fabricating independent runs',()=>{
    const result=longitudinalRunningResponse([run('a',0),run('a',0),run('b',14,{duration_minutes:NaN})],
      TODAY,{state:'no_recent_restriction_mention'});
    expect(result.continuity.duplicate_ids).toBe(1);
    expect(result.continuity.invalid_sessions).toBe(1);
    expect(result.summary).toBe('insufficient_observed_history');
  });
});
describe('owner-only longitudinal athlete state HTTP',()=>{
  const request=()=>new Request('https://test.invalid/athleteUnderstanding',{method:'POST'});
  function fixture(owner='u',invalid=false) {
    const entities={
      User:{get:vi.fn(async()=>({id:'u',data:{}}))},
      AthleteProfile:{filter:vi.fn(async()=>[{id:'a',created_by_id:owner}])},
      WorkoutSession:{filter:vi.fn(async()=>invalid?[{athlete_id:'other'}]:[run('one',0)])},
      DailyMetrics:{filter:vi.fn(async()=>[])},
      CoachMessage:{filter:vi.fn(async()=>[{athlete_id:'a',message_type:'coach',
        created_date:day(3)+'T12:00:00Z',content_text:'Take rehab precautions PRIVATE-DIAGNOSIS'}])},
    };
    const base44={auth:{me:vi.fn(async()=>({id:'u'}))},asServiceRole:{entities}};
    return {base44,entities};
  }
  it('returns owner-scoped observation with no raw coach notes or journal',async()=>{
    const {base44,entities}=fixture();
    const res=await handleAthleteUnderstanding(base44,request());
    expect(res.status).toBe(200);
    const obj=await res.json();
    expect(obj.schema_version).toBe(5);
    expect(obj.longitudinal_running.fitness_change).toBe('not_established');
    expect(JSON.stringify(obj)).not.toContain('PRIVATE-DIAGNOSIS');
    expect(entities.CoachMessage.filter).toHaveBeenCalled();
  });
  it('rejects foreign profile before reading activity or coaching',async()=>{
    const {base44,entities}=fixture('other');
    expect((await handleAthleteUnderstanding(base44,request())).status).toBe(404);
    expect(entities.CoachMessage.filter).not.toHaveBeenCalled();
  });
  it('fails closed on foreign workout row',async()=>{
    const {base44}=fixture('u',true);
    const res=await handleAthleteUnderstanding(base44,request());
    expect(res.status).toBe(503);
  });
});
