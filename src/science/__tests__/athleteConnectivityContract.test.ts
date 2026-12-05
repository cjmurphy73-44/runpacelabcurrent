import { describe, expect, it, vi } from 'vitest';
import { readScopedAthleteRows } from '../../../base44/shared/readScopedAthleteRows';
import { invalidateAthleteTrainingViews } from '../../lib/invalidateAthleteTrainingViews';

const id='owner-athlete',today='2026-11-30';
const record=(i:number,more:any={})=>({id:'row-'+i,athlete_id:id,date:today,
 sport:'cycling',duration_minutes:60,source_provider:'garmin',provider_activity_id:'g-'+i,...more});
const source=(records:any[])=>({filter:vi.fn(async(q:any,_order:string,limit:number,offset:number,fields:string[])=>{
 expect(q.athlete_id).toBe(id);
 expect(q.date.$gte).toBe(today);
 expect(q.date.$lte).toBe(today);
 expect(fields).toContain('sport');
 return records.slice(offset,offset+limit);
})});
describe('consistent athlete data contract across Home, AI and coaching',()=>{
 it.each([0,1,249,250,251,501,1251,2000])('reads %i workouts exhaustively without a 250-row feature mismatch',async(count)=>{
  const db=source(Array.from({length:count},(_,i)=>record(i)));
  const rows=await readScopedAthleteRows(db,id,today,['date','sport'],2000,today);
  expect(rows).toHaveLength(count);
  expect(db.filter).toHaveBeenCalledTimes(Math.floor(count/250)+1);
 });
 it('accepts both native SDK array and data-envelope responses but still verifies every row owner',async()=>{
  const records=[record(1),record(2)];
  const db=source(records);
  db.filter.mockImplementation(async(_q,_s,limit,offset)=>({data:records.slice(offset,offset+limit)} as any));
  expect(await readScopedAthleteRows(db,id,today,['sport'],2000,today)).toEqual(records);
  const foreign=source([record(1,{athlete_id:'foreign'})]);
  foreign.filter.mockResolvedValueOnce({data:[record(1,{athlete_id:'foreign'})]} as any);
  await expect(readScopedAthleteRows(foreign,id,today,['sport'],2000,today))
    .rejects.toThrow('invalid_owner_history');
 });
 it('never reports success from a history with more than 2000 rows',async()=>{
  const db=source(Array.from({length:2001},(_,i)=>record(i)));
  await expect(readScopedAthleteRows(db,id,today,['sport'],2000,today)).rejects.toThrow('history_exceeds_limit');
 });
 it('refuses foreign rows, malformed pages, duplicate ids or dates beyond the queried window',async()=>{
  for(const entries of [[record(1),record(2,{athlete_id:'foreign'})],
   [record(1),record(1)], [record(1,{date:'2026-12-01'})]]){
   await expect(readScopedAthleteRows(source(entries),id,today,['sport'],2000,today))
     .rejects.toThrow('invalid_owner_history');
  }
  await expect(readScopedAthleteRows({filter:async()=>({items:[]})},id,today,['sport']))
    .rejects.toThrow('history_page_unavailable');
 });
 it('allows recovery rows without a provider ID but never a foreign owner',async()=>{
  const good={athlete_id:id,date:today,hrv:48};
  const source={filter:vi.fn(async()=>[good])};
  const values=await readScopedAthleteRows(source,id,today,['hrv'],1000,today,false);
  expect(values).toEqual([good]);
  source.filter.mockResolvedValueOnce([{...good,athlete_id:'other'}]);
  await expect(readScopedAthleteRows(source,id,today,['hrv'],1000,today,false))
   .rejects.toThrow('invalid_owner_history');
 });
 it('invalidates all downstream views only after a confirmed import',async()=>{
  const invalidateQueries=vi.fn(async()=>{});
  await invalidateAthleteTrainingViews({invalidateQueries});
  expect((invalidateQueries as any).mock.calls.map((call:any[])=>call[0].queryKey)).toEqual([
   ['athlete-understanding-readonly-v5'],['workout-history'],['workouts'],['daily-metrics'],
   ['dailyMetrics'],['workoutSessions'],['weekly-volume-v2'],['active-schedule'],
   ['personal-record-history-v2'],['analytics-evidence-v5'],['workout-comparable-history-v1'],
  ]);
 });
});
