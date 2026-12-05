import {describe,it,expect} from 'vitest';
import {buildCombinedAthleteUnderstanding} from '../../../base44/shared/athleteUnderstanding';
import {buildCoachingEvidence} from '../../../base44/shared/coachingEvidence';
const today='2026-12-04';
const rows=Array.from({length:8},(_,week)=>[1,3].map((offset,i)=>({
 id:`w-${week}-${i}`,sport:week<4?'cycling':'running',
 date:new Date(Date.parse(today)-(week*7+offset)*86400000).toISOString().slice(0,10),
 duration_minutes:40,source_provider:'garmin',provider_activity_id:`g-${week}-${i}`,
}))).flat();
describe('shared training pattern evidence',()=>{
 it('describes a recorded sport interruption without inferring its cause',()=>{
  const report=buildCombinedAthleteUnderstanding(rows,[],today,[]);
  expect(report.training_patterns).toMatchObject({
   comparison_state:'descriptive_only',training_interruption_reason:'not_established',
   sports:expect.arrayContaining([expect.objectContaining({sport:'running',recent_minutes:0,
    prior_minutes:320,observation:'no_recent_saved_sessions_after_observed_pattern'})])
  });
 });
 it('withholds comparison on ambiguous identity or sparse history',()=>{
  for(const sample of [rows.slice(0,4),[...rows,{...rows[0],id:'duplicate'}]]){
   expect(buildCombinedAthleteUnderstanding(sample,[],today,[]).training_patterns)
    .toMatchObject({comparison_state:'insufficient_evidence',comparable_sport_mix_changes:[]});
  }
 });
 it('projects the same aggregate observations into coaching without personal identifiers',()=>{
  const coach=buildCoachingEvidence(rows,[],today);
  expect(coach.training_patterns).toEqual(buildCombinedAthleteUnderstanding(rows,[],today).training_patterns);
  expect(JSON.stringify(coach.training_patterns)).not.toContain('g-0-0');
 });
});
