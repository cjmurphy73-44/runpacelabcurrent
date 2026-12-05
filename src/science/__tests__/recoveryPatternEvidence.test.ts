import {describe,it,expect} from 'vitest';
import {recoveryPatternEvidence} from '../../../base44/shared/recoveryPatternEvidence';
import {buildCoachingEvidence} from '../../../base44/shared/coachingEvidence';
import {evidenceAwareAthleteContext} from '../../../base44/shared/athleteEvidence';
const today='2026-12-05';
const date=(n:number)=>new Date(Date.parse(today)-n*86400000).toISOString().slice(0,10);
const rows=Array.from({length:35},(_,i)=>({date:date(i),hrv:i<7?40:50,resting_hr:52}));
describe('personal recovery windows',()=>{
 it('uses separate calendar windows and independent channels',()=>{
  expect(recoveryPatternEvidence(rows,today)).toMatchObject({channels:{hrv:{state:'descriptive_only',recent_days:7,baseline_days:28,difference:-10,direction:'below_prior_baseline'},resting_hr:{direction:'within_usual_variation'},sleep_duration_hours:{state:'insufficient_observations'}}});
 });
 it('excludes conflicts and duplicates and refuses sparse history',()=>{
  const r=recoveryPatternEvidence([...rows.slice(0,3),rows[0],{...rows[1],hrv:90},...rows.slice(7)],today);
  expect(r).toMatchObject({channels:{hrv:{state:'insufficient_observations',recent_days:2,conflicting_days:1}}});
 });
 it('does not use stale readings as a recent baseline',()=>{
  expect(evidenceAwareAthleteContext([], [rows[0],...Array.from({length:7},(_,i)=>({date:date(50+i),hrv:60}))],today).recovery.hrv).toMatchObject({state:'insufficient_personal_baseline',baseline_days:0});
 });
 it('projects direction and coverage but no raw recovery values into coaching',()=>{
  const report=buildCoachingEvidence([],rows,today);
  expect(report.recovery_patterns).toMatchObject({channels:{hrv:{direction:'below_prior_baseline',recent_days:7}}});
  expect(JSON.stringify(report.recovery_patterns)).not.toContain('recent_median');
 });
});
