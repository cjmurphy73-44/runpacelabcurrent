import {describe,it,expect} from "vitest";
import {summarizeScheduleWeek} from "../../lib/weeklySchedulePresentation";
const days=Array.from({length:7},(_,i)=>`2026-12-${String(i+1).padStart(2,"0")}`);
const s=(id,date,extra={})=>({id,date,sport:"running",status:"pending",
 prescribed_duration_minutes:45,training_plan_id:"p1",...extra});
const plan={id:"p1"};
describe("Home and Calendar share the same honest saved schedule",()=>{
 it("shows every session on double-session training days, without collapsing one",()=>{
  const result=summarizeScheduleWeek({plan,sessions:[
    s("run",days[0]),s("swim",days[0],{sport:"swimming",status:"completed",prescribed_duration_minutes:60}),
    s("bike",days[1],{sport:"cycling",status:"partial",prescribed_duration_minutes:90}),
  ]},days);
  expect(result).toMatchObject({state:"available",sessionCount:3,resolvedCount:2,plannedMinutes:195});
  expect(result.days[0]).toMatchObject({state:"partially_resolved",resolved:1});
  expect(result.days[0].sessions.map(x=>x.id)).toEqual(["run","swim"]);
 });
 it("does not invent prescribed rest when a date has no saved session",()=>{
  const result=summarizeScheduleWeek({plan,sessions:[s("one",days[0])]},days);
  expect(result.days[1]).toMatchObject({state:"not_scheduled",sessions:[]});
  expect(result.days[1].plannedMinutes).toBe(0);
 });
 it("recognizes rest only when a plan explicitly schedules it",()=>{
  const result=summarizeScheduleWeek({plan,sessions:[
    s("rest",days[0],{sport:"rest",session_type:"rest",prescribed_duration_minutes:0}),
    s("run",days[1]),
  ]},days);
  expect(result.days[0].state).toBe("planned_rest");
  expect(result.days[1].state).toBe("scheduled");
 });
 it("distinguishes missing plan from a failed schedule request",()=>{
  expect(summarizeScheduleWeek({plan:null,sessions:[]},days).state).toBe("no_plan");
  expect(summarizeScheduleWeek(null,days).state).toBe("unavailable");
  expect(summarizeScheduleWeek({plan,sessions:null},days).state).toBe("unavailable");
 });
 it("safely ignores an eighth saved day supplied by the wider Home schedule read",()=>{
  const x=summarizeScheduleWeek({plan,sessions:[s("today",days[0]),s("eighth","2026-12-08")]},days);
  expect(x).toMatchObject({state:"available",sessionCount:1});
  expect(x.days).toHaveLength(7);
 });
 it("withholds a malformed or duplicated schedule rather than showing gaps",()=>{
  expect(summarizeScheduleWeek({plan,sessions:[s("one","not-a-date")]},days).state).toBe("unavailable");
  expect(summarizeScheduleWeek({plan,sessions:[s("one",days[0]),s("one",days[1])]},days).state).toBe("unavailable");
  expect(summarizeScheduleWeek({plan,sessions:[null]},days).state).toBe("unavailable");
 });
});
