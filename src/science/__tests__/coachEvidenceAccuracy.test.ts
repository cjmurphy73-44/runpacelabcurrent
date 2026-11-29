import { describe, it, expect } from 'vitest';
import { computeCoachBriefing } from '../../lib/coachBriefing';
import { computePhenotypeInsights } from '../../lib/athletePhenotyping';
const now = new Date(2026, 10, 29, 13, 37, 0);
const workout=(date:string,minutes=23)=>({
 id:'w:'+date,date,sport:'running',distance_km:4.1,
 duration_minutes:minutes,avg_hr:181,session_trimp:62,
});
const metric=(date:string,ctl=32,tsb=0,extras:Record<string,any>={})=>({
 date,calculated_ctl:ctl,calculated_atl:32,calculated_tsb:tsb,...extras,
});
describe('Dashboard coach observations: evidence and injury-safe language',()=>{
 it('reproduces screenshot values without claiming fitness decline or beneficial recovery',()=>{
   const sessions=[
     workout('2026-11-29',23),workout('2026-11-28',45),workout('2026-11-27',48),
     workout('2026-11-25',40),workout('2026-11-24',0),
     workout('2026-11-21',80),workout('2026-11-20',100),workout('2026-11-18',39),
   ];
   const metrics=[
     metric('2026-11-29',31.3,0),metric('2026-11-22',40,-2),
   ];
   const output=computeCoachBriefing(sessions,metrics,{now,historyLimit:30});
   const text=JSON.stringify(output).toLowerCase();
   expect(text).toContain('modelled training load');
   expect(text).toContain('31.3');
   expect(text).not.toMatch(/fitness down|productive training zone|good for absorbing|primed for|your consistency|losing fitness|readiness is good/);
   expect(text).toContain('injury');
   expect(output.some(x=>x.title==='Recorded training duration')).toBe(true);
 });
 it('suppresses false 7-day comparisons when session list hits backend loading limit',()=>{
   const sessions=[workout('2026-11-29'),workout('2026-11-27'),workout('2026-11-22')];
   const output=computeCoachBriefing(sessions,[],{now,historyLimit:3});
   expect(output.some(x=>x.title==='Recorded training coverage')).toBe(true);
   expect(output.some(x=>x.title==='Recorded training duration')).toBe(false);
 });
 it('uses date-matched CTL and never a seventh array element as one week ago',()=>{
   const metrics=[
      metric('2026-11-17',60,0),metric('2026-11-29',40,0),
      metric('2026-11-25',35,0),metric('2026-11-24',34,0),
      metric('2026-11-23',33,0),metric('2026-11-21',32,0),
      metric('2026-11-20',31,0),metric('2026-11-19',30,0),
   ];
   const text=computeCoachBriefing([],metrics,{now}).find(x=>x.title==='Modelled training load')?.text;
   expect(text).toContain('40.0');
   expect(text).toContain('changed by 7.0 points');
   expect(text).not.toContain('changed by -20.0');
 });
 it('does not show stale CTL or diagnose racing readiness from TSB',()=>{
   const output=computeCoachBriefing([], [metric('2026-11-18',34,30)], {now});
   expect(output.some(x=>x.title==='Modelled training load')).toBe(false);
 });
 it('requires three actual measurements in each dated week to compare HRV/sleep',()=>{
   const metrics=[
      metric('2026-11-29',30,0,{hrv:72,sleep_score:75}),
      metric('2026-11-28',31,0,{hrv:71,sleep_score:74}),
      metric('2026-11-20',30,0,{hrv:74,sleep_score:76}),
   ];
   const output=computeCoachBriefing([],metrics,{now});
   expect(output.some(x=>x.title==='Recorded HRV')).toBe(false);
   expect(output.some(x=>x.title==='Recorded sleep score')).toBe(false);
 });
 it('does not invent a recent workout from future or invalid dates',()=>{
   const output=computeCoachBriefing([workout('2026-12-03'),workout('nonsense')],[],{now});
   expect(output).toHaveLength(0);
 });
 it('never draws training prescription from non-missing recovery signals',()=>{
   const metrics:any[]=Array.from({length:14},(_,i)=>{
      const d=new Date(Date.UTC(2026,10,29-i)).toISOString().slice(0,10);
      return metric(d,40, -25,{hrv:i<7?40:60,resting_hr:i<7?70:60,calculated_atl:70});
   });
   const signals=metrics.map(m=>({date:m.date,hrv_ms:m.hrv}));
   const results=computePhenotypeInsights(metrics,signals,{now});
   const text=JSON.stringify(results).toLowerCase();
   expect(text).not.toMatch(/overreaching|sympathetic fatigue|exceptionally well|continue loading|ideal tsb|multiplier|standard rest/);
   expect(results[0]?.title).toBe('Recovery readings changed');
 });
 it('does not show phenotype insight with sparse HRV or missing baseline',()=>{
   const d=[metric('2026-11-29',50,-25,{hrv:30,resting_hr:72}),
     metric('2026-11-21',60,-25,{hrv:60,resting_hr:58})];
   expect(computePhenotypeInsights(d,[],{now})).toEqual([]);
 });
});
