import { describe, expect, it } from "vitest";
import { interpretAthleteEvidence } from "../../lib/athleteEvidenceDisplay";

const fixture = (changes={}) => ({
  state:"observational_only", schema_version:5,
  privacy:{journal_included:false,coach_access_to_journal:false},
  longitudinal_running:{
    state:"observational_only", recorded_volume_change_percent: -17.4,
    interruption_context:"no_recent_restriction_mention",
    continuity:{history_complete:true},
    weeks:Array.from({length:8},(_,weeks_ago)=>({
      weeks_ago,recorded_minutes:weeks_ago*25,
      distinct_running_days:weeks_ago>0?2:1,recorded_distance_km:4*weeks_ago,
    })),
    ...(changes.longitudinal_running||{}),
  },
  science_evidence_gate:{
    state:"evidence_bound",running_volume:"descriptive_recorded_minutes",
    warning_codes:[],...(changes.science_evidence_gate||{}),
  },
  history:{state:"available",recorded_sports:{running:{sessions:7,minutes:350},cycling:{sessions:3,minutes:210},swimming:{sessions:2,minutes:90}}},
  workout_provenance:{
    state:"source_metadata_audit_only",
    counts:{hr_stream_coverage_reported:7,summary_estimated:2},
    ...(changes.workout_provenance||{}),
  },
  ...Object.fromEntries(Object.entries(changes).filter(([k])=>!["longitudinal_running","science_evidence_gate","workout_provenance"].includes(k))),
});
describe("Athlete Home verified evidence presentation",()=>{
 it("shows eight historical calendar buckets without claiming physiological fitness",()=>{
   const x=interpretAthleteEvidence(fixture());
   expect(x.state).toBe("available");
   expect(x.weeks.map(w=>w.age)).toEqual([7,6,5,4,3,2,1,0]);
   expect(x.volumeChange).toBe(-17.4);
   expect(x.sports.map(s=>s.sport)).toEqual(["running","cycling","swimming"]);
   expect(x.sportWindowDays).toBe(28);
   expect(x.notes.join(" ")).toMatch(/not a measure of fitness/);
 });
 it("withholds change percent when confidence gate says insufficient",()=>{
   const x=interpretAthleteEvidence(fixture({science_evidence_gate:{running_volume:"withheld"}}));
   expect(x.volumeChange).toBeNull();
 });
 it("flags conflicting source identities and missing source records separately",()=>{
   const c=interpretAthleteEvidence(fixture({science_evidence_gate:{warning_codes:["duplicate_recording_identity"]}}));
   const u=interpretAthleteEvidence(fixture({science_evidence_gate:{warning_codes:["incomplete_recording_identity"]}}));
   expect(c.sourceQuality).toBe("conflict");
   expect(u.sourceQuality).toBe("incomplete");
 });
 it("never equates a coaching restriction mention with medical clearance",()=>{
   const x=interpretAthleteEvidence(fixture({longitudinal_running:{interruption_context:"possible_interruption_context"}}));
   expect(x.context).toBe("restriction_mentioned");
 });
 it("fails closed for unknown schema or privacy contract",()=>{
   expect(interpretAthleteEvidence(fixture({schema_version:4})).state).toBe("unavailable");
   expect(interpretAthleteEvidence(fixture({privacy:{journal_included:true,coach_access_to_journal:false}})).state).toBe("unavailable");
   expect(interpretAthleteEvidence({state:"unavailable"}).state).toBe("unavailable");
 });
 it("rejects duplicate buckets, invalid values, and incomplete payloads",()=>{
   let weeks=fixture().longitudinal_running.weeks;
   expect(interpretAthleteEvidence(fixture({longitudinal_running:{weeks:[...weeks.slice(0,7),weeks[0]]}})).state).toBe("unavailable");
   expect(interpretAthleteEvidence(fixture({longitudinal_running:{weeks:[...weeks.slice(0,7),{...weeks[7],recorded_minutes:-8}]}})).state).toBe("unavailable");
   expect(interpretAthleteEvidence(fixture({workout_provenance:{state:"unavailable"}})).state).toBe("unavailable");
 });
});
