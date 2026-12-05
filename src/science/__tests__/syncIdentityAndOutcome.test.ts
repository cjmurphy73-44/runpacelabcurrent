import { describe, expect, it } from 'vitest';
import { garminActivityId, isDuplicateGarminSession } from '../../../base44/shared/garminActivityIdentity';
import { summarizeProviderSyncResult } from '../../lib/providerSyncResult';

const date='2026-11-30';
const session=(id)=>({
  date,sport:'running',duration_minutes:45,distance_km:8.1,
  source_provider:'garmin',provider_activity_id:id,
});
describe('Garmin idempotency and historical identity',()=>{
  it('uses the same Garmin provider ID for webhook and historical payload variants',()=>{
    expect(garminActivityId({activityId:123456})).toBe('123456');
    expect(garminActivityId({activity_id:'123456'})).toBe('123456');
    expect(garminActivityId({summaryId:'123456'})).toBe('123456');
    expect(garminActivityId({summary_id:'123456'})).toBe('123456');
  });
  it('rejects malformed provider IDs instead of interpolating untrusted data',()=>{
    expect(garminActivityId({activityId:'../1234'})).toBeNull();
    expect(garminActivityId({activityId:''})).toBeNull();
    expect(garminActivityId({activityId:'-'.repeat(129)})).toBeNull();
  });
  it('does not drop two same-day workouts with distinct provider identities',()=>{
    expect(isDuplicateGarminSession(session('a-1'),session('a-2'))).toBe(false);
    expect(isDuplicateGarminSession(session('a-1'),session('a-1'))).toBe(true);
    expect(isDuplicateGarminSession({...session('a-1'),source_provider:'coros'},session('a-1'))).toBe(false);
  });
  it('conservatively reconciles sessions without provider identities',()=>{
    expect(isDuplicateGarminSession({...session('a-1'),provider_activity_id:null},session('a-2'))).toBe(true);
    expect(isDuplicateGarminSession({...session('a-1'),provider_activity_id:null,duration_minutes:49},session('a-2'))).toBe(false);
  });
});
describe('one truthful dashboard sync outcome for both providers',()=>{
  it('does not mistake a partial HTTP 200 for a completed sync',()=>{
    const outcome=summarizeProviderSyncResult({success:false,outcome:'partial',imported:2,errors:1},'COROS','sync_historical');
    expect(outcome).toMatchObject({workouts:2,recovery:0,completed:false});
    expect(outcome.issues.join(' ')).toContain('incomplete');
  });
  it('does not say up to date on an unverified/missing response',()=>{
    expect(summarizeProviderSyncResult({},'Garmin','sync_historical').completed).toBe(false);
    expect(summarizeProviderSyncResult(undefined,'Garmin','sync_historical').issues.length).toBeGreaterThan(0);
  });
  it('counts COROS recovery days as recovery, never as workouts',()=>{
    expect(summarizeProviderSyncResult({success:true,imported:3},'COROS','sync_recovery')).toMatchObject({
      workouts:0,recovery:3,issues:[],completed:true,
    });
  });
  it('counts both Garmin workout and recovery changes',()=>{
    expect(summarizeProviderSyncResult({success:true,imported:4,recovery_imported:2},'Garmin','sync_historical')).toMatchObject({
      workouts:4,recovery:2,completed:true,
    });
  });
  it('turns detailed archive diagnostics into safe actionable categories without leaking a raw provider response',()=>{
    const outcome=summarizeProviderSyncResult({
      success:false,outcome:'partial',imported:1,archive_unavailable:1,
      error_messages:['Original archive failed: access_token=sensitive-private-value'],
    },'COROS','sync_historical');
    expect(outcome.completed).toBe(false);
    expect(outcome.workouts).toBe(1);
    expect(outcome.issues.join(' ')).toMatch(/archival verification/i);
    expect(outcome.issues.join(' ')).not.toContain('sensitive-private-value');
  });
  it('distinguishes an expired token from other provider failures without exposing raw errors',()=>{
    const outcome=summarizeProviderSyncResult({
      success:false,imported:0,error:'OAuth token expired token-12345',
    },'COROS','sync_historical');
    expect(outcome.issues.join(' ')).toContain('Provider authorisation needs attention');
    expect(outcome.issues.join(' ')).not.toContain('token-12345');
  });
  it('reports background recording and load failures despite successful activity saves',()=>{
    const outcome=summarizeProviderSyncResult({
      success:true,imported:1,archive_unavailable:1,training_load_refreshed:false,
    },'COROS','sync_historical');
    expect(outcome.completed).toBe(false);
    expect(outcome.workouts).toBe(1);
  });
});
