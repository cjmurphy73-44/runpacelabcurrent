import {describe,it,expect} from 'vitest';
import {matchedIntensityRecovery} from '../../../base44/shared/matchedIntensityRecovery';
import {buildCombinedAthleteUnderstanding} from '../../../base44/shared/athleteUnderstanding';
const today='2026-12-05';
const date=(n:number)=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
const workouts=Array.from({length:12},(_,i)=>({id:'w'+i,date:date(i*3+2),sport:'running',duration_minutes:40,avg_hr:i%2?155:135,load_source:'stream',load_coverage_pct:95,source_provider:'garmin',provider_activity_id:'g'+i}));
const recovery=workouts.flatMap((w,i)=>[{date:w.date,hrv:50},{date:date(i*3+1),hrv:i%2?42:48}]);
const result=(w:any[]=workouts,r:any[]=recovery)=>matchedIntensityRecovery(w,r,today);
const running=(w:any[]=workouts,r:any[]=recovery)=>result(w,r).results?.find(x=>x.sport==='running')?.channels.hrv;
describe('matched recorded HR and recovery',()=>{
 it('matches six independent same-sport days at similar durations',()=>{
  expect(running()).toMatchObject({state:'descriptive_only',matched_pairs:6,lower_hr_median_bpm:135,higher_hr_median_bpm:155,paired_median_difference:-6,paired_min_difference:-6,paired_max_difference:-6});
 });
 it('withholds comparisons for different durations, sports or incomplete HR coverage',()=>{
  for(const rows of [workouts.map((w,i)=>({...w,duration_minutes:i%2?80:40})),workouts.map((w,i)=>({...w,sport:i%2?'cycling':'running'})),workouts.map(w=>({...w,load_coverage_pct:50}))])
   expect(running(rows)).toMatchObject({state:'insufficient_matched_days'});
 });
 it('withholds ambiguous days and conflicting recovery readings',()=>{
  expect(running([...workouts,{...workouts[0],id:'extra',provider_activity_id:'extra'}])).toMatchObject({state:'insufficient_matched_days'});
  expect(running(workouts,[...recovery,{date:workouts[0].date,hrv:90}])).toMatchObject({state:'insufficient_matched_days'});
 });
 it('rejects duplicate source identities',()=>{
  expect(result([...workouts,{...workouts[0],id:'extra'}])).toMatchObject({state:'unavailable',reason:'recording_identity_uncertain'});
 });
 it('does not depend on row order or recovery outcome for matching',()=>{
  expect(result([...workouts].reverse(),[...recovery].reverse())).toEqual(result());
 });
 it('connects owner report without raw identifiers or causal claims',()=>{
  const report=buildCombinedAthleteUnderstanding(workouts,recovery,today);
  expect(report.matched_intensity_recovery).toEqual(result());
  expect(JSON.stringify(report.matched_intensity_recovery)).not.toContain('g0');
  expect(result().causality).toBe('not_established');
 });
});
