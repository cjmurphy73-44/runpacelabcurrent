import {describe,it,expect,vi} from 'vitest';
import {loadWorkoutComparableHistory} from '../../lib/workoutComparableHistory';
const day='2026-12-01';
const origin={id:'reference',athlete_id:'owner',sport:'running',date:day};
const dateAt=offset=>new Date(Date.parse(day+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const row=(i,offset,sport='running',extra={})=>({
 id:'w-'+i,athlete_id:'owner',sport,date:dateAt(offset),
 duration_minutes:40,distance_km:8+(i>=3?0.2:0),
 avg_hr:145,load_source:'stream',load_coverage_pct:95,...extra,
});
const older=[row(0,-49),row(1,-42),row(2,-35)];
const recent=[row(3,-17),row(4,-10),row(5,-3)];
describe('owner-scoped matched-effort workout history',()=>{
 it('shows only descriptive comparisons on three older and recent distinct days',async()=>{
  const filter=vi.fn(async()=>[...older,...recent]);
  const result=await loadWorkoutComparableHistory({filter},origin);
  expect(result.state).toBe('descriptive_only');
  expect(result.comparison.older.distinct_days).toBe(3);
  expect(result.comparison.recent.distinct_days).toBe(3);
  expect(result.comparison.uncertainty.join(' ')).toMatch(/does not establish adaptation/);
  expect(filter).toHaveBeenCalledWith({
   athlete_id:'owner',sport:'running',date:{$gte:'2026-10-06',$lte:'2026-12-01'},
  },'-date',121,0,expect.any(Array));
 });
 it('reports insufficient data when sensor coverage is sparse',async()=>{
  const filter=vi.fn(async()=>[...older,...recent].map(r=>({...r,load_coverage_pct:12})));
  const result=await loadWorkoutComparableHistory({filter},origin);
  expect(result.state).toBe('insufficient_comparable_sessions');
 });
 it('rejects foreign rows, duplicates and truncated pages rather than inferring improvement',async()=>{
  const foreign={filter:vi.fn(async()=>[row(1,-2,'running',{athlete_id:'foreign'})])};
  expect((await loadWorkoutComparableHistory(foreign,origin)).state).toBe('unavailable');
  const duplicate={filter:vi.fn(async()=>[older[0],older[0]])};
  expect((await loadWorkoutComparableHistory(duplicate,origin)).state).toBe('unavailable');
  const truncated={filter:vi.fn(async()=>Array.from({length:121},(_,i)=>row(i,-i%56)))};
  expect((await loadWorkoutComparableHistory(truncated,origin)).state).toBe('unavailable');
 });
 it('does not infer missing comparisons for unsupported sports or broken response envelopes',async()=>{
  const filter=vi.fn();
  expect((await loadWorkoutComparableHistory({filter},{...origin,sport:'swimming'})).state).toBe('not_comparable');
  expect(filter).not.toHaveBeenCalled();
  filter.mockResolvedValue({error:'offline'});
  expect((await loadWorkoutComparableHistory({filter},origin)).state).toBe('unavailable');
 });
});
