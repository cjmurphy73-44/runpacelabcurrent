import {describe,it,expect} from 'vitest';
import { buildCoachingEvidence } from '../../../base44/shared/coachingEvidence';
import { buildCombinedAthleteUnderstanding } from '../../../base44/shared/athleteUnderstanding';
const day='2026-11-30';
function date(age:number){return new Date(Date.parse(day+'T00:00:00Z')-age*86400000).toISOString().slice(0,10);}
const rows=[35,38,41,44,2,5,8,11].map((age,i)=>({
 id:'swim-'+i,athlete_id:'owner',date:date(age),sport:'swimming',
 duration_seconds:(i<4?120:110)*12,distance_km:1.2,
 source_provider:'garmin',provider_activity_id:'g-'+i,
 private_notes:'SECRET_PRIVATE_NOTES',
}));
describe('inter-feature intelligence communications',()=>{
 it('uses identical deterministic sport findings in coach and owner reports',()=>{
  const owner=buildCombinedAthleteUnderstanding(rows,[],day);
  const coach=buildCoachingEvidence(rows,[],day);
  expect(owner.matched_efforts.swimming.state).toBe('descriptive_only');
  if(owner.matched_efforts.swimming.state!=='descriptive_only') throw Error('insufficient fixture evidence');
  expect(coach).toMatchObject({state:'observational_only',
   matched_sport_observations:{swimming:{
     state:'descriptive_only',metric:'recorded_seconds_per_100m',
     change:owner.matched_efforts.swimming.recorded_pace_change_percent,
     fitness_change:'not_established',
   }}});
 });
 it('provides recording source caveats consistently without claiming full archival readback',()=>{
  const withQuality=rows.map((r,i)=>({...r,
    load_source:i<3?'stream':i<6?'summary':'none',
    load_coverage_pct:i<3?95:0,
    original_recording_sha256:i===0?'a'.repeat(64):undefined,
  }));
  const result=buildCoachingEvidence(withQuality,[],day);
  expect(result).toMatchObject({
    recording_evidence:{
      state:'metadata_only',reported_hr_stream_sessions:3,
      estimated_summary_sessions:3,original_archive_readback:'not_verified',
    },
  });
  expect(JSON.stringify(result)).not.toContain('a'.repeat(64));
 });
 it('never exposes diary, private notes, athlete ID or menstruation in coaching evidence',()=>{
  const report=buildCoachingEvidence(rows.map(r=>({...r,
    private_health_journal:'CONFIDENTIAL_MENSTRUAL_DIARY',
    notes:'CONFIDENTIAL_MESSAGE',
  })),[],day);
  const serialized=JSON.stringify(report);
  for(const text of ['SECRET_PRIVATE_NOTES','CONFIDENTIAL_MENSTRUAL_DIARY',
    'CONFIDENTIAL_MESSAGE','"athlete_id"','"period_started"']){
   expect(serialized).not.toContain(text);
  }
 });
 it('keeps low-evidence sports unavailable instead of implying an improvement',()=>{
  const report=buildCoachingEvidence(rows.slice(0,2),[],day);
  expect(report.matched_sport_observations.swimming.state)
    .toBe('insufficient_comparable_sessions');
  expect(report.matched_sport_observations.cycling.state)
    .not.toBe('descriptive_only');
 });
});
