import { describe, expect, it, vi } from 'vitest';
import {
  fetchCompleteGarminHistory, resolveGarminNextPage, GarminHistoryPageError,
} from '../../../base44/shared/garminHistoryPagination';

const url = 'https://garmin.test/wellness/activities';
const row = n => ({activityId:'id-'+n,date:'2026-11-30',sport:'running',duration_seconds:1500});
function responder(pages) {
  const request = vi.fn(async current => {
    const response = pages[current];
    return response instanceof Response ? response : Response.json(response);
  });
  return request;
}
describe('bounded complete Garmin history retrieval',()=>{
  it('follows same-origin absolute and query-only continuation links',async()=>{
    const second = url+'?cursor=2', third = url+'?cursor=3';
    const request = responder({
      [url]:{activities:[row(1)],next:'?cursor=2'},
      [second]:{items:[row(2)],next_page:third},
      [third]:{data:[row(3)]},
    });
    const output = await fetchCompleteGarminHistory(url,'token-test',request);
    expect(output).toMatchObject({pages:3,activities:[row(1),row(2),row(3)]});
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[1][0]).toBe(second);
    for(const args of request.mock.calls as unknown as Array<[string,RequestInit]>) {
      expect(args[1]).toMatchObject({headers:{Authorization:'Bearer token-test'},redirect:'error'});
    }
  });
  it('refuses untrusted continuation hosts, insecure URLs and changed paths',()=>{
    for(const next of [
      'https://evil.example/activities','http://garmin.test/wellness/activities',
      'https://garmin.test/wellness/activities/other',
      '//evil.example/activities','#fragment','javascript:alert(1)', 'opaque-token',
    ]) {
      expect(()=>resolveGarminNextPage(next,url,url)).toThrow(GarminHistoryPageError);
    }
  });
  it('detects repeat-page loops before any new network request',async()=>{
    const request=responder({[url]:{activities:[row(1)],next:'?cursor=2'},
      [url+'?cursor=2']:{activities:[row(2)],next:url}});
    await expect(fetchCompleteGarminHistory(url,'secret',request)).rejects.toMatchObject({code:'pagination_loop'});
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('rejects unknown continuation types instead of inventing a cursor protocol',async()=>{
    const request=responder({[url]:{activities:[row(1)],next:42}});
    await expect(fetchCompleteGarminHistory(url,'secret',request)).rejects.toMatchObject({code:'unsupported_continuation'});
  });
  it('fails closed if any later page is not JSON, without returning partially collected rows',async()=>{
    const request=responder({[url]:{activities:[row(1)],next:'?cursor=2'},
      [url+'?cursor=2']:new Response('bad json',{status:200})});
    await expect(fetchCompleteGarminHistory(url,'secret',request)).rejects.toMatchObject({code:'invalid_page'});
  });
  it('rejects oversized pages before JSON parsing',async()=>{
    const request=responder({[url]:new Response('[]',{headers:{'Content-Length':'2000001'}})});
    await expect(fetchCompleteGarminHistory(url,'secret',request)).rejects.toMatchObject({code:'page_oversized'});
  });
  it('stops at 2,000 rows, never returning an incomplete 2,001-row history',async()=>{
    const first=Array.from({length:2000},(_,i)=>row(i));
    const request=responder({[url]:{activities:first,next:'?cursor=2'},
      [url+'?cursor=2']:{activities:[row(2001)]}});
    await expect(fetchCompleteGarminHistory(url,'secret',request)).rejects.toMatchObject({code:'history_limit'});
  });
  it('rejects non-array page content',async()=>{
    const request=responder({[url]:{activities:{id:'bad'}}});
    await expect(fetchCompleteGarminHistory(url,'secret',request)).rejects.toMatchObject({code:'invalid_page'});
  });
  it('handles a legacy array-only response',async()=>{
    const request=responder({[url]:[row(1),row(2)]});
    expect(await fetchCompleteGarminHistory(url,'secret',request))
      .toMatchObject({pages:1,activities:[row(1),row(2)]});
  });
});
