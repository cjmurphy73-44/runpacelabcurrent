import { describe, expect, it } from 'vitest';
import { summarizeVisibleWorkouts } from '../../lib/visibleWorkoutFallback';

const date='2026-11-30';
const row=(id,overrides={})=>({
  id,athlete_id:'a-1',date,sport:'running',duration_minutes:40,...overrides,
});
describe('limited saved workout history fallback',()=>{
  it('provides only observed saved sessions, never fitness or readiness',()=>{
    const report=summarizeVisibleWorkouts([
      row('r1'),row('r2',{sport:'cycling',duration_minutes:70}),
      row('r3',{athlete_id:'foreign'}),row('r1'),
    ],'a-1',date);
    expect(report).toMatchObject({state:'limited_saved_workouts',sessions:2,minutes:110,
      truncated:false,source:'owner_scoped_dashboard_workout_list'});
    expect(report.weeks[0]).toMatchObject({minutes:40,sessions:1});
    expect(JSON.stringify(report)).not.toMatch(/fitness|recovery|clearance|readiness|medical/);
  });
  it('never shows foreign athlete, invalid dates or missing durations',()=>{
    expect(summarizeVisibleWorkouts([
      row('foreign',{athlete_id:'other'}),
      row('invalid-date',{date:'2026-02-30'}),
      row('missing',{duration_minutes:null}),
      row('far-future',{date:'2027-01-01'}),
    ],'a-1',date)).toBeNull();
  });
  it('counts saved duration_seconds when duration_minutes was not populated',()=>{
    const report=summarizeVisibleWorkouts([
      row('one',{duration_minutes:null,duration_seconds:3600,sport:'cycling'}),
      row('two',{duration_minutes:45,duration_seconds:1800,sport:'running'}),
    ],'a-1',date);
    expect(report).toMatchObject({sessions:2,minutes:90});
    expect(report.sports).toContainEqual({sport:'cycling',sessions:1,minutes:60});
    expect(report.sports).toContainEqual({sport:'running',sessions:1,minutes:30});
  });
  it('explicitly labels the 60-row dashboard listing as truncated',()=>{
    const list=Array.from({length:60},(_,n)=>row('r'+n));
    const report=summarizeVisibleWorkouts(list,'a-1',date);
    expect(report).toMatchObject({truncated:true,sessions:60});
  });
  it('rejects oversized or untrusted list inputs',()=>{
    expect(summarizeVisibleWorkouts(Array.from({length:61},(_,n)=>row('r'+n)),'a-1',date)).toBeNull();
    expect(summarizeVisibleWorkouts([row('r1')],null,date)).toBeNull();
  });
});