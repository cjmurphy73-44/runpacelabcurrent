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
 it("only presents comparable sport observations with evidence and privacy gates",()=>{
   const observations={
     swimming:{state:"descriptive_only",sport:"swimming",metric:"recorded_seconds_per_100m",
       quality:"recorded_session_summaries_only",
       older:{median_seconds_per_100m:120,distinct_days:4},
       recent:{median_seconds_per_100m:110,distinct_days:4},
       recorded_pace_change_percent:-8.33},
     cycling:{state:"descriptive_only",sport:"cycling",metric:"average_power_watts",
       older:{median_metric:205,distinct_days:3},recent:{median_metric:220,distinct_days:3},
       relative_change_percent:7.32},
   };
   const audited=fixture({matched_efforts:observations});
   expect(interpretAthleteEvidence(audited).sportComparisons.map(x=>x.sport))
     .toEqual(["cycling","swimming"]);
   const collision=fixture({matched_efforts:observations,workout_provenance:{
     state:"source_metadata_audit_only",counts:{collisions:1}}});
   expect(interpretAthleteEvidence(collision).sportComparisons).toEqual([]);
   const invented=fixture({matched_efforts:{swimming:{...observations.swimming,
     quality:"unknown",recorded_pace_change_percent:-99}}});
   expect(interpretAthleteEvidence(invented).sportComparisons).toEqual([]);
 });
 it("keeps TRIMP and TSS separate and checks source breakdown totals",()=>{
   const history={state:"available",recorded_sports:{running:{sessions:1,minutes:50}},
     load_by_unit:{
       trimp:{total:65,sessions:1,stream:1,estimated:0,unspecified:0},
       tss:{total:125,sessions:2,stream:1,estimated:1,unspecified:0},
       unknown:3,
     }};
   const result=interpretAthleteEvidence(fixture({history}));
   expect(result.loadBreakdown).toMatchObject({
     units:{trimp:{total:65,sessions:1},tss:{total:125,sessions:2}},
     windowDays:28,unknownSessions:3,
   });
   const broken=structuredClone(history);
   broken.load_by_unit.tss.sessions=3;
   expect(interpretAthleteEvidence(fixture({history:broken})).loadBreakdown).toBeNull();
 });
 it("validates multi-sport weekly totals before displaying sport filters",()=>{
   const weekly=Array.from({length:8},(_,weeks_ago)=>({
     weeks_ago,
     all:{sessions:3,recorded_minutes:120,observed_days:2},
     running:{sessions:1,recorded_minutes:30,observed_days:1},
     cycling:{sessions:1,recorded_minutes:60,observed_days:1},
     swimming:{sessions:1,recorded_minutes:30,observed_days:1},
     other:{sessions:0,recorded_minutes:0,observed_days:0},
   }));
   const timeline={state:"observational_only",schema_version:1,completeness:"saved_workouts_only",
     groups:["all","running","cycling","swimming","other"],
     weeks:weekly,exclusions:{invalid_sessions:0,colliding_recordings:0,
       duplicate_row_ids:0,sessions_missing_source_identity:0}};
   const interpreted=interpretAthleteEvidence(fixture({multisport_training_timeline:timeline}));
   expect(interpreted.state).toBe("available");
   expect(interpreted.multisportTimeline.weeks[0].cycling.minutes).toBe(60);
   expect(interpreted.multisportTimeline.weeks[0].all.sessions).toBe(3);
   const corrupted=structuredClone(timeline);
   corrupted.weeks[0].all.recorded_minutes=1000;
   expect(interpretAthleteEvidence(fixture({multisport_training_timeline:corrupted})).multisportTimeline).toBeNull();
   const corruptedDays=structuredClone(timeline);
   corruptedDays.weeks[0].swimming.observed_days=4;
   expect(interpretAthleteEvidence(fixture({multisport_training_timeline:corruptedDays})).multisportTimeline).toBeNull();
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
