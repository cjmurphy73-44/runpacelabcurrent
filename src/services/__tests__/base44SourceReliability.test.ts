import {beforeEach,describe,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({filter:vi.fn(),list:vi.fn()}));
vi.mock('@/api/base44Client',()=>({
  base44:{entities:{WorkoutSession:{filter:mocks.filter,list:mocks.list}}},
}));
import {base44WorkoutSessionRepo} from '../adapters/base44';
beforeEach(()=>{mocks.filter.mockReset();mocks.list.mockReset();});
const row={id:'w1',athlete_id:'owner-1',date:'2026-11-30',sport:'cycling'};
describe('frontend repositories fail closed on incomplete athlete history',()=>{
 it('accepts verified array and data-envelope native responses',async()=>{
  mocks.filter.mockResolvedValueOnce([row]).mockResolvedValueOnce({data:[row]});
  expect(await base44WorkoutSessionRepo.filter({athlete_id:'owner-1'})).toEqual([row]);
  expect(await base44WorkoutSessionRepo.filter({athlete_id:'owner-1'})).toEqual([row]);
  expect(mocks.list).not.toHaveBeenCalled();
 });
 it('never silently switches to first-page list after failed filtered backend request',async()=>{
  mocks.filter.mockRejectedValueOnce(new Error('provider unavailable'));
  mocks.list.mockResolvedValueOnce([]);
  await expect(base44WorkoutSessionRepo.filter({athlete_id:'owner-1'}))
    .rejects.toThrow('provider unavailable');
  expect(mocks.list).not.toHaveBeenCalled();
 });
 it('never presents malformed provider response as no workout',async()=>{
  mocks.filter.mockResolvedValueOnce({error:'provider unavailable'});
  await expect(base44WorkoutSessionRepo.filter({athlete_id:'owner-1'}))
    .rejects.toThrow('source response unavailable');
 });
 it('refuses foreign and malformed rows even if the remote filter returns them',async()=>{
  mocks.filter.mockResolvedValueOnce([ {...row,athlete_id:'foreign'} ])
    .mockResolvedValueOnce([null]);
  await expect(base44WorkoutSessionRepo.filter({athlete_id:'owner-1'}))
    .rejects.toThrow('filtered response inconsistent');
  await expect(base44WorkoutSessionRepo.filter({athlete_id:'owner-1'}))
    .rejects.toThrow('source row unavailable');
 });
 it('filtered list delegates to native filter rather than searching an arbitrary page',async()=>{
  mocks.filter.mockResolvedValueOnce({data:[row]});
  expect(await base44WorkoutSessionRepo.list({athlete_id:'owner-1'})).toEqual([row]);
  expect(mocks.list).not.toHaveBeenCalled();
 });
 it('unfiltered list still uses native list and rejects invalid envelopes',async()=>{
  mocks.list.mockResolvedValueOnce({data:[row]}).mockResolvedValueOnce(null);
  expect(await base44WorkoutSessionRepo.list()).toEqual([row]);
  await expect(base44WorkoutSessionRepo.list()).rejects.toThrow('source response unavailable');
 });
});
