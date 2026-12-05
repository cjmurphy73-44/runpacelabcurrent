import { describe, expect, it, vi } from 'vitest';
import { readExistingWorkoutDates } from '../../../base44/shared/readExistingWorkoutDates';

const ATHLETE='owned-athlete';
const day='2026-11-30';
const rows=(n:number)=>Array.from({length:n},(_,i)=>({
  id:`workout-${String(i).padStart(5,'0')}`,date:day,
  athlete_id:ATHLETE,sport:'running',provider_activity_id:`garmin-${i}`,
}));
function store(items:any[], mutate?:(page:any[],offset:number)=>any[]) {
  return {filter:vi.fn(async (scope:any,sort:string,limit:number,offset:number)=>{
    expect(scope.athlete_id).toBe(ATHLETE);
    expect(sort).toBe('id');
    const selected=items.filter(item=>scope.date.$in.includes(item.date))
      .sort((a,b)=>a.id.localeCompare(b.id)).slice(offset,offset+limit);
    return mutate?mutate(selected,offset):selected;
  })};
}
describe('owner-scoped existing workout history',()=>{
  it.each([0,1,249,250,251,499,500,501,1251])('loads all %i existing rows without 500-row truncation',async size=>{
    const storage=store(rows(size));
    const byDate=await readExistingWorkoutDates(storage,ATHLETE,[day]);
    expect(byDate.get(day)||[]).toHaveLength(size);
    const expectedCalls=Math.floor(size/250)+1;
    expect(storage.filter).toHaveBeenCalledTimes(expectedCalls);
    if(size===501)expect(byDate.get(day)?.at(-1)?.provider_activity_id).toBe('garmin-500');
  });
  it('does not re-run the same date queries for duplicate date lists',async()=>{
    const storage=store(rows(4));
    const byDate=await readExistingWorkoutDates(storage,ATHLETE,[day,day,day]);
    expect(byDate.get(day)).toHaveLength(4);
    expect(storage.filter).toHaveBeenCalledTimes(1);
  });
  it('refuses a foreign-athlete row before returning any partial history',async()=>{
    const storage=store(rows(251),(page,offset)=>
      offset===250?[{...page[0],athlete_id:'foreign'}]:page);
    await expect(readExistingWorkoutDates(storage,ATHLETE,[day]))
      .rejects.toThrow('existing_workout_page_unverified');
  });
  it('refuses malformed responses rather than silently treating missing data as zero workouts',async()=>{
    const storage={filter:vi.fn(async()=>({items:[]}))};
    await expect(readExistingWorkoutDates(storage,ATHLETE,[day]))
      .rejects.toThrow('existing_workout_page_unverified');
  });
  it('refuses more than 3000 results, rather than importing possible duplicates',async()=>{
    const storage=store(rows(3001));
    await expect(readExistingWorkoutDates(storage,ATHLETE,[day]))
      .rejects.toThrow('existing_workout_limit');
  });
  it('enforces a maximum scope and prevents invalid dates',async()=>{
    const storage=store([]);
    await expect(readExistingWorkoutDates(storage,ATHLETE,['2026-11-30','2026/11/30']))
      .rejects.toThrow('existing_workout_scope_invalid');
    expect(storage.filter).not.toHaveBeenCalled();
  });
});