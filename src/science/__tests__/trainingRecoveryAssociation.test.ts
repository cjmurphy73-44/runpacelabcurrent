import {describe,it,expect} from 'vitest';
import {trainingRecoveryAssociation} from '../../../base44/shared/trainingRecoveryAssociation';
import {buildCombinedAthleteUnderstanding} from '../../../base44/shared/athleteUnderstanding';
const today='2026-12-05';
const date=(n:number)=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
const workouts=Array.from({length:12},(_,i)=>({id:'w'+i,date:date(i*3+1),sport:'running',duration_minutes:i%2?80:30,source_provider:'garmin',provider_activity_id:'g'+i}));
const recovery=workouts.flatMap((w,i)=>[{date:w.date,hrv:50},{date:date(i*3),hrv:i%2?42:48}]);
describe('within-athlete training and recovery associations',()=>{
 it('compares distinct dated pairs and preserves direction and units',()=>{
  expect(trainingRecoveryAssociation(workouts,recovery,today)).toMatchObject({causality:'not_established',channels:{hrv:{state:'descriptive_only',paired_days:12,shorter_days:6,longer_days:6,shorter_median_change:-2,longer_median_change:-8,difference:-6},resting_hr:{state:'insufficient_observations'}}});
 });
 it('rejects duplicate recording identities',()=>{
  expect(trainingRecoveryAssociation([...workouts,{...workouts[0],id:'duplicate'}],recovery,today)).toMatchObject({state:'unavailable',reason:'recording_identity_uncertain'});
 });
 it('does not create a rest control or fill missing recovery days',()=>{
  expect(trainingRecoveryAssociation(workouts.slice(0,4),recovery,today)).toMatchObject({channels:{hrv:{state:'insufficient_observations',paired_days:4}}});
  expect(trainingRecoveryAssociation(workouts,[...recovery,{date:workouts[0].date,hrv:90}],today)).toMatchObject({channels:{hrv:{state:'insufficient_observations',paired_days:11}}});
 });
 it('withholds results for equal duration exposures',()=>{
  expect(trainingRecoveryAssociation(workouts.map(w=>({...w,duration_minutes:30})),recovery,today)).toMatchObject({channels:{hrv:{state:'insufficient_workload_contrast'}}});
 });
 it('exposes only aggregates in the shared intelligence report',()=>{
  const result=buildCombinedAthleteUnderstanding(workouts,recovery,today,[]);
  expect(result.training_recovery_association).toEqual(trainingRecoveryAssociation(workouts,recovery,today));
  expect(JSON.stringify(result.training_recovery_association)).not.toContain('g0');
 });
});
