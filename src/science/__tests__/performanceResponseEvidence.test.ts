import {describe,it,expect} from 'vitest';
import {performanceResponseEvidence} from '../../../base44/shared/performanceResponseEvidence';
import {buildCombinedAthleteUnderstanding} from '../../../base44/shared/athleteUnderstanding';
const today='2026-12-05';
const date=(age:number)=>new Date(Date.parse(today)-age*86400000).toISOString().slice(0,10);
const workouts=Array.from({length:8},(_,i)=>{
 const age=3+i*10, higher=i%2===1;
 const make=(offset:number,minutes:number,extra={})=>({id:`w-${i}-${offset}`,date:date(age+offset),sport:'running',
 duration_minutes:minutes,source_provider:'garmin',provider_activity_id:`g-${i}-${offset}`,...extra});
 return [make(0,40,{avg_hr:145,distance_km:higher?8.4:8,load_source:'stream',load_coverage_pct:95}),
 ...[2,4,6].map(n=>make(n,higher?60:30))];
}).flat();
const recovery=Array.from({length:8},(_,i)=>({date:date(4+i*10),hrv:i%2?45:50}));
const report=(w:any[]=workouts,r:any=recovery)=>performanceResponseEvidence(w,r,today);
const run=(w:any[]=workouts,r:any=recovery)=>report(w,r).results?.find(x=>x.sport==='running');
describe('individual performance context',()=>{
 it('compares four non-overlapping pairs with known 5 percent output contrast',()=>{
  expect(run()).toMatchObject({state:'descriptive_only',matched_pairs:4,lower_preceding_minutes:90,higher_preceding_minutes:180,paired_output_change_percent:{median:5,min:5,max:5},prior_day_hrv_context:{state:'descriptive_only',pairs:4,lower_exposure_median:50,higher_exposure_median:45}});
 });
 it('keeps independent performance evidence without recovery',()=>{
  expect(run(workouts,null)).toMatchObject({state:'descriptive_only',prior_day_hrv_context:{state:'insufficient_observations',pairs:0}});
 });
 it('rejects duplicate recordings and withholds sparse or mixed-sport exposure',()=>{
  expect(report([...workouts,{...workouts[0],id:'duplicate'}])).toMatchObject({state:'unavailable'});
  expect(run(workouts.slice(0,16))).toMatchObject({state:'insufficient_matched_windows'});
  expect(run(workouts.map(w=>w.id.endsWith('-2')?{...w,sport:'cycling'}:w))).toMatchObject({state:'insufficient_matched_windows'});
 });
 it('rejects unmatched HR and missing HR coverage',()=>{
  expect(run(workouts.map(w=>w.id.startsWith('w-1-')?{...w,avg_hr:165}:w))).toMatchObject({state:'insufficient_matched_windows'});
  expect(run(workouts.map(w=>({...w,load_coverage_pct:50})))).toMatchObject({state:'insufficient_matched_windows'});
 });
 it('separates cycling watts from running speed',()=>{
  const cycling=workouts.map(w=>({...w,sport:'cycling',power_coverage_pct:95,avg_power:("distance_km" in w && w.distance_km===8.4)?210:200}));
  expect(report(cycling).results?.find(x=>x.sport==='cycling')).toMatchObject({state:'descriptive_only',metric:'recorded_average_power_watts',paired_output_change_percent:{median:5}});
  expect(report(cycling.map(w=>({...w,power_coverage_pct:undefined}))).results?.find(x=>x.sport==='cycling')).toMatchObject({state:'insufficient_matched_windows'});
 });
 it('preserves output under shuffled input and exposes only aggregate observations',()=>{
  expect(report([...workouts].reverse(),[...recovery].reverse())).toEqual(report());
  expect(buildCombinedAthleteUnderstanding(workouts,recovery,today).performance_response).toEqual(report());
  expect(JSON.stringify(report())).not.toContain('g-0-0');
 });
});