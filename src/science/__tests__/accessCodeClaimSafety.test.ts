import { describe, expect, it, vi } from 'vitest';
import { confirmedConditionalClaim, claimAccessCodeOnce } from '../../../base44/shared/accessCodeClaim';

const entry={id:'code-owner',code:'TPL-ABCD-EFGH-JKLM',used_count:0,max_uses:1};
const setup=(result:unknown,latest=1)=>{
  const store={updateMany:vi.fn(async()=>result),
    filter:vi.fn(async()=>[{...entry,used_count:latest}])};
  return store;
};
describe('paid access-code grant safety',()=>{
  it('never interprets a generic success flag, ambiguous object or array as atomic proof',()=>{
    for(const response of [undefined,null,{},true,[],{success:true},{count:1},{modifiedCount:0},{modifiedCount:2},
      {modifiedCount:1,affectedRows:0}]){
      expect(confirmedConditionalClaim(response)).toBe(false);
    }
  });
  it('requires exactly one affected row confirmed by the conditional DB operation',()=>{
    for(const response of [{modifiedCount:1},{affectedRows:1},{modified_count:1},{affected_rows:1}]){
      expect(confirmedConditionalClaim(response)).toBe(true);
    }
  });
  it('allows only a verified conditional claim plus exact readback',async()=>{
    const store=setup({modifiedCount:1},1);
    expect(await claimAccessCodeOnce(store,entry.code,entry)).toBe('claimed');
    expect(store.updateMany).toHaveBeenCalledWith({id:entry.id,used_count:0},{$inc:{used_count:1}});
  });
  it('never provisions after an ambiguous SDK acknowledgement, even if someone else advanced the counter',async()=>{
    const store=setup({success:true},1);
    expect(await claimAccessCodeOnce(store,entry.code,entry)).toBe('unavailable');
    expect(store.filter).not.toHaveBeenCalled();
  });
  it('never provisions when a concurrent process advanced beyond the maximum',async()=>{
    const store=setup({modifiedCount:1},2);
    expect(await claimAccessCodeOnce(store,entry.code,entry)).toBe('unavailable');
  });
  it('never claims a consumed or invalid code',async()=>{
    const store=setup({modifiedCount:1});
    expect(await claimAccessCodeOnce(store,entry.code,{...entry,used_count:1})).toBe('exhausted');
    expect(await claimAccessCodeOnce(store,entry.code,{...entry,max_uses:NaN})).toBe('unavailable');
    expect(store.updateMany).not.toHaveBeenCalled();
  });
});
