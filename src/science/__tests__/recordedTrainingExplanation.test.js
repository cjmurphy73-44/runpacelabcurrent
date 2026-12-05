import {describe,it,expect} from "vitest";
import {describeRecordedTraining} from "../../lib/recordedTrainingExplanation";
const timeline=(mod={})=>({
 weeks:Array.from({length:8},(_,age)=>({
   age,all:{minutes:age<4?100:150,sessions:2,days:2},
   running:{minutes:age<4?25:50,sessions:1,days:1},
   cycling:{minutes:age<4?75:100,sessions:1,days:1},
   swimming:{minutes:0,sessions:0,days:0},
   other:{minutes:0,sessions:0,days:0},
 })),
 exclusions:{invalid_sessions:0,colliding_recordings:0,duplicate_row_ids:0,
   sessions_missing_source_identity:0},
 ...mod,
});
const evidence=(change={})=>({state:"available",sourceQuality:"metadata_only",
 multisportTimeline:timeline(),...change});
describe("derived athlete narrative uses real recent observations only",()=>{
 it("correctly compares recent age 0–3 to older 4–7 without claiming fitness",()=>{
  const summary=describeRecordedTraining(evidence());
  expect(summary).toMatchObject({
    state:"available",recordedMinutes:400,recordedSessions:8,
    trend:{recentMinutes:400,priorMinutes:600,change:-33,descriptor:"lower"},
    automaticPlanChanges:false,
  });
  expect(summary.notes[0]).toMatchObject({kind:"sport_mix",title:"Most recorded time: Cycling"});
  expect(summary.notes[0].description).toMatch("75%");
  expect(summary.notes[1].description).toContain("400 versus 600 saved minutes");
  expect(summary.notes[1].description).toContain("does not establish a fitness change");
 });
 it("does not imply progress from incomplete/duplicate provider identities",()=>{
  for(const exclusions of [
   {invalid_sessions:0,colliding_recordings:1,duplicate_row_ids:0,sessions_missing_source_identity:0},
   {invalid_sessions:0,colliding_recordings:0,duplicate_row_ids:0,sessions_missing_source_identity:2}
  ]){
    const s=describeRecordedTraining(evidence({multisportTimeline:timeline({exclusions})}));
    expect(s.trend).toBeNull();
    expect(s.notes[1].kind).toBe("quality");
    expect(s.notes[1].description).toMatch(/recording/i);
  }
 });
 it("withholds change when fewer than six observed dates across three weeks",()=>{
  const t=timeline();
  for(let i=0;i<4;i++)t.weeks[i].all.days=i===0?1:0;
  const s=describeRecordedTraining(evidence({multisportTimeline:t}));
  expect(s.trend).toBeNull();
  expect(s.notes[1].kind).toBe("quality");
 });
 it("does not call missing workouts verified rest",()=>{
  const t=timeline();for(const w of t.weeks.slice(0,4)){
   w.all.minutes=0;w.all.sessions=0;w.all.days=0;
   w.cycling.minutes=0;w.running.minutes=0;
  }
  const s=describeRecordedTraining(evidence({multisportTimeline:t}));
  expect(s.notes[0].kind).toBe("missing_recent");
  expect(s.notes[0].description).toMatch(/does not confirm whether you trained or rested/);
  expect(s.trend).toBeNull();
 });
 it("fails closed when evidence is unavailable or week data is incomplete",()=>{
  expect(describeRecordedTraining({state:"unavailable"}).state).toBe("unavailable");
  expect(describeRecordedTraining(evidence({multisportTimeline:{weeks:[]}}))).toMatchObject({
   state:"unavailable",trend:null,notes:[],
  });
 });
});
