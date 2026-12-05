import { describe, expect, it } from 'vitest';
import { buildMultisportTrainingTimeline } from '../../../base44/shared/multisportTrainingTimeline';
import { buildCombinedAthleteUnderstanding } from '../../../base44/shared/athleteUnderstanding';

const today='2026-11-30';
const row=(id:string,sport:string,seconds:number,extra:any={})=>({
  id,athlete_id:'athlete-test',date:today,sport,duration_seconds:seconds,
  source_provider:'garmin',provider_activity_id:id,...extra,
});
const group=(result:any, age:number, name:string)=>result.weeks[age][name];

describe('multi-sport recorded training provenance',()=>{
  it('tracks run, trail, cycle, MTB, swim, triathlon without mixing disciplines or double counting',()=>{
    const sessions=[
      row('r1','running',1800), row('r2','trail_running',2400),
      row('c1','cycling',3600),row('c2','mountain_biking',1800),
      row('s1','swimming',1200),row('tri','triathlon',4200),
    ];
    const result=buildMultisportTrainingTimeline(sessions,today);
    expect(result.state).toBe('observational_only');
    expect(group(result,0,'running')).toMatchObject({sessions:2,recorded_minutes:70,observed_days:1});
    expect(group(result,0,'cycling')).toMatchObject({sessions:2,recorded_minutes:90});
    expect(group(result,0,'swimming')).toMatchObject({sessions:1,recorded_minutes:20});
    expect(group(result,0,'other')).toMatchObject({sessions:1,recorded_minutes:70});
    expect(group(result,0,'all')).toMatchObject({sessions:6,recorded_minutes:250,observed_days:1});
    expect(result.limits.join(' ')).toMatch(/not fitness|not actual rest/i);
  });
  it('does not infer rest from unrecorded days and keeps empty weeks explicit',()=>{
    const result=buildMultisportTrainingTimeline([row('run','running',1800)],today);
    expect(result.weeks).toHaveLength(8);
    expect(group(result,7,'all')).toMatchObject({sessions:0,recorded_minutes:0,observed_days:0});
    expect(result.completeness).toBe('saved_workouts_only');
  });
  it('excludes BOTH conflicting provider recordings rather than doubling training',()=>{
    const result=buildMultisportTrainingTimeline([
      row('a','cycling',2700,{provider_activity_id:'same'}),
      row('b','cycling',2700,{provider_activity_id:'same'}),
      row('clean','swimming',1500),
    ],today);
    expect(group(result,0,'all').recorded_minutes).toBe(25);
    expect(result.exclusions.colliding_recordings).toBe(2);
  });
  it('does not count exact repeated row IDs twice',()=>{
    const first=row('one','running',1500);
    const result=buildMultisportTrainingTimeline([first,first],today);
    expect(group(result,0,'all').sessions).toBe(1);
    expect(result.exclusions.duplicate_row_ids).toBe(1);
  });
  it('never invents mixed-sport splits or equates TRIMP with TSS',()=>{
    const result=buildMultisportTrainingTimeline([
      row('tri','triathlon',3600,{session_trimp:155,session_tss:200}),
    ],today);
    expect(group(result,0,'other').recorded_minutes).toBe(60);
    expect(group(result,0,'running').recorded_minutes).toBe(0);
    expect(result.weeks[0]).not.toHaveProperty('session_trimp');
    expect(result.weeks[0]).not.toHaveProperty('session_tss');
    expect(result.weeks[0]).not.toHaveProperty('fitness_score');
  });
  it('rejects corrupt durations, unknown sports and impossible dates without counting them',()=>{
    const result=buildMultisportTrainingTimeline([
      row('bad1','running',-100),row('bad2','running',Number.NaN),
      row('bad3','made_up_sport',1800),row('bad4','cycling',1800,{date:'2026-02-30'}),
      row('good','rowing',2400,{source_provider:null,provider_activity_id:null}),
    ],today);
    expect(group(result,0,'all')).toMatchObject({sessions:1,recorded_minutes:40});
    expect(result.exclusions.invalid_sessions).toBe(3);
    expect(result.exclusions.sessions_missing_source_identity).toBe(1);
  });
  it('keeps time-window boundaries and excludes future/older rows',()=>{
    const result=buildMultisportTrainingTimeline([
      row('old','running',1500,{date:'2026-10-05'}),
      row('last','running',1500,{date:'2026-10-06'}),
      row('future','running',1500,{date:'2026-12-01'}),
    ],today);
    expect(group(result,7,'running').sessions).toBe(1);
    expect(result.weeks.reduce((sum:any,w:any)=>sum+w.all.sessions,0)).toBe(1);
  });
  it('is integrated into the owner-scoped read-only athlete understanding report',()=>{
    const combined=buildCombinedAthleteUnderstanding([
      row('a','running',3600),row('b','cycling',1800),row('c','swimming',2400),
    ],[],today);
    expect(combined).toMatchObject({
      state:'observational_only',schema_version:5,
      privacy:{journal_included:false,coach_access_to_journal:false},
      multisport_training_timeline:{state:'observational_only',schema_version:1},
    });
    expect(group(combined.multisport_training_timeline,0,'all').recorded_minutes).toBe(130);
  });
  it('describes only observed four-week patterns with repeated weeks and dates',()=>{
    const dateAt=(age:number)=>new Date(Date.parse(today+'T00:00:00Z')-age*86400000)
      .toISOString().slice(0,10);
    const workouts=[0,2,7,9,14,16,21,23,28,30,35,37,42,44,49,51].map((age,i)=>
      row('swim-'+i,'swimming',(age<28?2400:3600),{date:dateAt(age)}));
    const summary=buildMultisportTrainingTimeline(workouts,today);
    expect(summary.weekly_pattern.swimming).toMatchObject({
      state:'descriptive_only',recent_four_weeks:{recorded_minutes:320,
        weeks_with_saved_sessions:4,observed_workout_days:8},
      prior_four_weeks:{recorded_minutes:480,weeks_with_saved_sessions:4,
        observed_workout_days:8},
      recorded_minutes_change_percent:-33.3,fitness_change:'not_established',
    });
    expect(summary.weekly_pattern.cycling.recorded_minutes_change_percent).toBeNull();
    expect(summary.weekly_pattern.cycling.state).toBe('insufficient_observed_history');
  });
  it('withholds longitudinal comparisons if duplicate, invalid or missing identity records appear',()=>{
    const dateAt=(age:number)=>new Date(Date.parse(today+'T00:00:00Z')-age*86400000)
      .toISOString().slice(0,10);
    const ages=[0,2,7,9,14,16,21,23,28,30,35,37,42,44,49,51];
    const workouts=ages.map((age,i)=>row('swim-'+i,'swimming',2400,{date:dateAt(age)}));
    workouts[0].provider_activity_id=workouts[1].provider_activity_id;
    const result=buildMultisportTrainingTimeline(workouts,today);
    expect(result.weekly_pattern.swimming.state).toBe('insufficient_observed_history');
    expect(result.weekly_pattern.swimming.recorded_minutes_change_percent).toBeNull();
  });
  it('fails closed when the date or session source is invalid',()=>{
    expect(buildMultisportTrainingTimeline([], '2026-02-30').state).toBe('unavailable');
    expect(buildMultisportTrainingTimeline(null,today).state).toBe('unavailable');
  });
});
