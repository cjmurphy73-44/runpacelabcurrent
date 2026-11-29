// Mainline integration acceptance: science remains observational and read-only.
import { describe, it, expect } from 'vitest';
import { scienceEvidenceGate } from '../../../base44/shared/scienceEvidenceGate';
import { buildCombinedAthleteUnderstanding } from '../../../base44/shared/athleteUnderstanding';

const TODAY='2026-11-29';
const day=(days:number)=>new Date(Date.parse(TODAY+'T00:00:00Z')-days*86400000).toISOString().slice(0,10);
const workouts=(trusted=true)=>[0,2,7,9,14,16,21,23,28,30,35,37,42,44,49,51].map((age,i)=>({
  id:'w'+i,athlete_id:'a',date:day(age),sport:'running',duration_minutes:age<28?30:60,
  distance_km:6,avg_hr:145,load_source:'summary',load_coverage_pct:0,
  ...(trusted?{source_provider:'garmin',provider_activity_id:'garmin-'+i}:{}),
}));
describe('combined athlete science evidence decisions',()=>{
  it('allows recorded-minute trends but never fitness claims or automatic prescriptions',()=>{
    const report=buildCombinedAthleteUnderstanding(workouts(),[],TODAY,[]);
    expect(report.schema_version).toBe(5);
    expect(report.science_evidence_gate).toMatchObject({
      state:'evidence_bound',
      running_volume:'descriptive_recorded_minutes',
      physiology_change:'not_established',
      injury_clearance:'not_established',
      durable_full_recording:'not_verified',
      automatic_plan_adjustment:'not_authorized',
    });
    expect(JSON.stringify(report)).not.toContain('menstrual');
  });
  it('preserves the distinction between missing source identity and verified durability',()=>{
    const report=buildCombinedAthleteUnderstanding(workouts(false),[],TODAY,[]);
    expect(report.science_evidence_gate.warning_codes).toContain('incomplete_recording_identity');
    expect(report.science_evidence_gate.durable_full_recording).toBe('not_verified');
  });
  it('withholds running trend under a duplicated provider recording',()=>{
    const rows=workouts();
    (rows[1] as any).provider_activity_id=(rows[0] as any).provider_activity_id;
    const report=buildCombinedAthleteUnderstanding(rows,[],TODAY,[]);
    expect(report.science_evidence_gate.running_volume).toBe('withheld');
    expect(report.science_evidence_gate.warning_codes).toContain('duplicate_recording_identity');
  });
  it('withholds matched effort when ingestion source coverage is suspect',()=>{
    const rows=workouts();
    rows[0].load_source='stream';
    rows[0].load_coverage_pct=25;
    const report=buildCombinedAthleteUnderstanding(rows,[],TODAY,[]);
    expect(report.science_evidence_gate.matched_pace_hr).toBe('withheld');
    expect(report.science_evidence_gate.warning_codes).toContain('inconsistent_hr_stream_provenance');
  });
  it('cannot manufacture evidence from incomplete source objects',()=>{
    expect(scienceEvidenceGate(null,null,null)).toMatchObject({
      state:'unavailable',reason:'incomplete_science_sources',
    });
  });
});
