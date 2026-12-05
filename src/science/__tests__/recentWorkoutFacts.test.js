import {describe,it,expect} from "vitest";
import {presentRecentWorkoutFacts} from "../../lib/recentWorkoutFacts";
describe("recorded workout quick facts across endurance sports",()=>{
 it("shows running elapsed pace and HR as recorded summary, not calculated fitness",()=>{
  const x=presentRecentWorkoutFacts({sport:"running",distance_km:10,duration_minutes:50,avg_hr:150});
  expect(x.facts).toEqual(["50 min","10 km","150 bpm avg"]);
  expect(x.rate).toMatchObject({label:"Avg pace",value:"5:00 /km"});
  expect(x.rate.note).toMatch(/pauses may affect this average/);
 });
 it("uses cycling speed in km/h instead of running pace",()=>{
  const x=presentRecentWorkoutFacts({sport:"cycling",distance_km:30,duration_seconds:3600,avg_hr:135});
  expect(x.rate).toMatchObject({label:"Avg speed",value:"30.0 km/h"});
  expect(x.facts).toContain("60 min");
 });
 it("uses swimming 100-metre pace and sub-kilometre distance in metres",()=>{
  const x=presentRecentWorkoutFacts({sport:"swimming",distance_km:0.8,duration_minutes:20});
  expect(x.rate.value).toBe("2:30 /100m");
  expect(x.facts).toContain("800 m");
 });
 it("never invents pace for strength, yoga, triathlon without decomposed legs",()=>{
  for(const sport of ["strength","yoga"]){
    expect(presentRecentWorkoutFacts({sport,distance_km:3,duration_minutes:40}).rate).toBeNull();
  }
  const multisport=presentRecentWorkoutFacts({sport:"triathlon",duration_minutes:90});
  expect(multisport.rate).toBeNull();
 });
 it("rejects implausible duration, distance, speed or HR rather than displaying nonsense",()=>{
  expect(presentRecentWorkoutFacts({sport:"running",distance_km:100,duration_minutes:4,avg_hr:999}).rate).toBeNull();
  expect(presentRecentWorkoutFacts({sport:"running",distance_km:100,duration_minutes:4,avg_hr:999}).facts).not.toContain("999 bpm avg");
  expect(presentRecentWorkoutFacts({sport:"cycling",distance_km:30,duration_minutes:-3}).rate).toBeNull();
  expect(presentRecentWorkoutFacts({sport:"running",distance_km:Infinity,duration_minutes:30}).rate).toBeNull();
 });
});
