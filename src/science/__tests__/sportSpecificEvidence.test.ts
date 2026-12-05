import {describe,it,expect} from 'vitest';
import {compareRecordedSwimmingPace} from '../../../base44/shared/sportSpecificEvidence';
import {buildCombinedAthleteUnderstanding} from '../../../base44/shared/athleteUnderstanding';
const today='2026-11-30';
const dated=(age:number)=>new Date(Date.parse(today+'T00:00:00Z')-age*86400000).toISOString().slice(0,10);
const row=(id:string,age:number,pace:number,other:any={})=>({
  id,athlete_id:'athlete',date:dated(age),sport:'swimming',
  duration_seconds:pace*10*1.2,distance_km:1.2,
  source_provider:'garmin',provider_activity_id:id,...other,
});
const source=()=>[35,38,41,44].map((age,i)=>row('old-'+i,age,120))
  .concat([2,5,8,11].map((age,i)=>row('new-'+i,age,110)));
describe('longitudinal swimming evidence',()=>{
 it('computes median seconds per 100m from repeated comparable swims, no fitness inference',()=>{
   const result=compareRecordedSwimmingPace(source(),today);
   expect(result).toMatchObject({
     state:'descriptive_only',sport:'swimming',metric:'recorded_seconds_per_100m',
     older:{sessions:4,distinct_days:4,median_seconds_per_100m:120},
     recent:{sessions:4,distinct_days:4,median_seconds_per_100m:110},
     recorded_pace_change_percent:-8.33,
     fitness_change:'not_established',quality:'recorded_session_summaries_only',
   });
   if (result.state !== 'descriptive_only') throw new Error('Expected repeated swimming observations');
   expect(result.uncertainty.join(' ')).toMatch(/pool length|open-water/);
 });
 it('fails closed when only two independent dates exist per period',()=>{
   const few=[row('old-1',35,120),row('old-2',38,120),row('new-1',2,110),row('new-2',5,110)];
   expect(compareRecordedSwimmingPace(few,today)).toMatchObject({state:'insufficient_comparable_sessions'});
 });
 it('excludes swims with missing owner-scoped source identity',()=>{
   const swims=source().map((r,i)=>i===0?{...r,source_provider:null,provider_activity_id:null}:r);
   expect(compareRecordedSwimmingPace(swims,today)).toMatchObject({
     state:'descriptive_only',
   });
   const missing=source().map(r=>({...r,source_provider:null,provider_activity_id:null}));
   expect(compareRecordedSwimmingPace(missing,today)).toMatchObject({
     state:'insufficient_comparable_sessions',excluded_unknown_identity:8,
   });
 });
 it('refuses duplicated provider identity instead of reporting improved pace',()=>{
   const swims=source();
   swims[1].provider_activity_id=swims[0].provider_activity_id;
   expect(compareRecordedSwimmingPace(swims,today)).toMatchObject({
     state:'insufficient_comparable_sessions',excluded_duplicates:1,
   });
 });
 it('refuses incomparable distances and implausible pace records',()=>{
   const swims=source().map((r,i)=>i>=4?{...r,distance_km:4.5}:r);
   expect(compareRecordedSwimmingPace(swims,today).state).toBe('insufficient_comparable_sessions');
   expect(compareRecordedSwimmingPace([row('bad',2,120,{duration_seconds:-1})],today).state)
     .toBe('insufficient_comparable_sessions');
 });
 it('does not count future rows, non-swimming activities or invalid dates',()=>{
   const swims=source().slice(0,3).concat([
     row('future',-1,110),row('bad',2,110,{date:'2026-02-30'}),
     row('cycling',5,110,{sport:'cycling'}),
   ]);
   expect(compareRecordedSwimmingPace(swims,today).state).toBe('insufficient_comparable_sessions');
 });
 it('does not change privacy of the combined athlete report',()=>{
   const report=buildCombinedAthleteUnderstanding(source().map(r=>({...r,private_notes:'PRIVATE'})),[],today,[]);
   expect(report.matched_efforts.swimming).toMatchObject({state:'descriptive_only'});
   expect(JSON.stringify(report)).not.toContain('PRIVATE');
   expect(report.privacy).toMatchObject({journal_included:false,coach_access_to_journal:false});
   expect(report.science_evidence_gate.automatic_plan_adjustment).toBe('not_authorized');
 });
});
