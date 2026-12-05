import {describe,it,expect} from 'vitest';
import {shouldRefreshAthleteHome,ATHLETE_HOME_REFRESH_MS} from '../../lib/athleteHomeFreshness';

const fresh={now:1_000_000,lastSuccess:1_000_000-ATHLETE_HOME_REFRESH_MS,
 visible:true,online:true,inFlight:false};
describe('Home background-webhook freshness safety',()=>{
 it('refreshes an old visible athlete tab when returning online',()=>{
  expect(shouldRefreshAthleteHome(fresh)).toBe(true);
  expect(shouldRefreshAthleteHome({...fresh,lastSuccess:undefined})).toBe(true);
 });
 it('does not hammer the provider on repeated focus events',()=>{
  expect(shouldRefreshAthleteHome({...fresh,lastSuccess:fresh.now-ATHLETE_HOME_REFRESH_MS+1})).toBe(false);
  expect(shouldRefreshAthleteHome({...fresh,inFlight:true})).toBe(false);
  expect(shouldRefreshAthleteHome({...fresh,visible:false})).toBe(false);
  expect(shouldRefreshAthleteHome({...fresh,online:false})).toBe(false);
 });
 it('uses an explicit three minute freshness limit, not a stale success from a future clock',()=>{
  expect(ATHLETE_HOME_REFRESH_MS).toBe(180000);
  expect(shouldRefreshAthleteHome({...fresh,lastSuccess:fresh.now+1000})).toBe(false);
  expect(shouldRefreshAthleteHome({...fresh,now:NaN})).toBe(false);
 });
});
