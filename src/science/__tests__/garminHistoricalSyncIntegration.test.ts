// @vitest-environment node
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

let bundled: string | null = null;
async function invokeGarminHistory(options: {
  activities?: any[]; next?: string; pages?: Record<string, any>;
  oauth?: 'success' | 'rejected' | 'identity-unavailable';
  callbackQuery?: string;
  bulkMode?: 'all'|'partial'|'unknown'; existing?: any[];
}) {
  if (!bundled) {
    const output = await build({
      entryPoints:['base44/functions/garminSync/entry.ts'],
      bundle:true,write:false,platform:'node',format:'iife',
      plugins:[{name:'synthetic-garmin-history',setup(builder){
        builder.onResolve({filter:/^npm:@base44\/sdk@/},()=>({path:'sdk',namespace:'stub'}));
        builder.onResolve({filter:/^npm:fit-file-parser$/},()=>({path:'fitparser',namespace:'stub'}));
        builder.onResolve({filter:/garminAuth\.ts$/},()=>({path:'auth',namespace:'stub'}));
        builder.onResolve({filter:/syncLookback\.ts$/},()=>({path:'lookback',namespace:'stub'}));
        builder.onResolve({filter:/ctlRecalc\.ts$/},()=>({path:'load',namespace:'stub'}));
        builder.onResolve({filter:/recoveryIngest\.ts$/},()=>({path:'recovery',namespace:'stub'}));
        builder.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:
          args.path==='sdk'?'export function createClientFromRequest(){return globalThis.base44;}':
          args.path==='fitparser'?'export default class FitParser {}':
          args.path==='auth'?'export function garminConfig(){return {apiBase:"https://garmin.test",dataConfigured:true,oauthConfigured:true,clientId:"test-client",clientSecret:"test-secret",authorizeUrl:"https://garmin.test/consent",tokenUrl:"https://garmin.test/token"};}export function garminRedirectUri(){return "https://example.test";}export async function refreshGarminToken(conn){return {accessToken:conn.access_token};}':
          args.path==='lookback'?'export async function getSyncLookbackDays(){return 90;}':
          args.path==='load'?'export async function recomputeCTLATLTSB(){return {success:true};}':
          'export function normalizeGarminRecovery(){return null;}export async function ingestRecovery(){return {skipped:true};}',
        }));
      }}],
    });
    bundled=output.outputFiles[0].text;
  }
  const owner = {id:'owner-test-1'};
  const athlete = {id:'athlete-test-1',created_by_id:owner.id,resting_hr:55,max_heart_rate:190,weight_kg:70};
  const sessions:any[]=[...(options.existing || [])];
  const connection = {id:'garmin-conn-1',athlete_id:athlete.id,access_token:'synthetic-access'};
  const connectionUpdate=vi.fn(async ()=>({}));
  const bulk=vi.fn(async (rows:any[])=>{
    const returned=options.bulkMode==='unknown'?undefined:options.bulkMode==='partial'?rows.slice(0,1):rows;
    if(Array.isArray(returned)) for(const row of returned) sessions.push({...row,id:`saved-${sessions.length+1}`});
    return returned;
  });
  const entities={
    User:{get:vi.fn(async()=>owner)},
    AthleteProfile:{filter:vi.fn(async()=>[athlete]),get:vi.fn(async()=>athlete)},
    GarminConnection:{filter:vi.fn(async()=>[connection]),update:connectionUpdate},
    WorkoutSession:{filter:vi.fn(async()=>sessions),bulkCreate:bulk},
    DailyMetrics:{filter:vi.fn(async()=>[])},
  };
  const base44={auth:{me:vi.fn(async()=>owner)},asServiceRole:{entities}};
  const fetch=vi.fn(async (url, init?: RequestInit)=>{
    if (String(url).endsWith('/token')) {
      return options.oauth === 'rejected' ? Response.json({}, { status: 400 })
        : Response.json({access_token:'new-token',refresh_token:'new-refresh'});
    }
    if (String(url) === 'https://apis.garmin.com/wellness-api/rest/user/id') {
      return options.oauth === 'identity-unavailable' ? Response.json({}, { status: 503 })
        : Response.json({userId:'provider-user-123'});
    }
    if(options.pages && Object.prototype.hasOwnProperty.call(options.pages,String(url))) {
      const page=options.pages[String(url)];
      return page instanceof Response ? page : Response.json(page);
    }
    if(String(url).endsWith('/activities')) return Response.json(options.next
      ? {activities:options.activities||[],next:options.next}:options.activities||[]);
    if(String(url).endsWith('/dailies')) return Response.json([]);
    throw Error('Unexpected provider endpoint');
  });
  let handler:any;
  runInNewContext(bundled,{
    base44,fetch,Request,Response,URL,URLSearchParams,TextEncoder,TextDecoder,crypto,Uint8Array,ArrayBuffer,
    Date,btoa,console:{warn:vi.fn(),error:vi.fn(),log:vi.fn()},
    Deno:{serve:(fn:any)=>{handler=fn;},env:{get:()=>''}},
  });
  if (options.callbackQuery !== undefined) {
    const response = await handler(new Request('https://test.example/garminSync' + options.callbackQuery, {
      headers: {'X-Base44-App-Url':'https://untrusted.example'},
    }));
    return {response,payload:null,sessions,bulk,connectionUpdate,fetch};
  }
  if (options.oauth) {
    const authorize = await handler(new Request('https://test.example/garminSync', {
      method: 'POST', body: JSON.stringify({action:'authorize'}),
    }));
    expect(authorize.status).toBe(200);
    const url = new URL((await authorize.json()).authorize_url);
    const invalid = await handler(new Request('https://test.example/garminSync?code=demo&state=invalid'));
    expect(invalid.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    const response = await handler(new Request('https://test.example/garminSync?' +
      new URLSearchParams({code:'synthetic-code',state:url.searchParams.get('state')!})));
    return {response,payload:null,sessions,bulk,connectionUpdate,fetch,url};
  }
  const response=await handler(new Request('https://test.example/garminSync',{
    method:'POST',body:JSON.stringify({action:'sync_historical'}),
  }));
  return {response,payload:await response.json(),sessions,bulk,connectionUpdate,fetch};
}
const activity=(id:string)=>({
  activityId:id,date:new Date().toISOString().slice(0,10),sport:'running',
  duration_seconds:2700,distance_km:8.1,avg_heart_rate:145,
});
describe('Garmin historical backend executable integration',()=>{
  it('persists distinct same-day activity IDs without dropping the second workout',async()=>{
    const out=await invokeGarminHistory({activities:[activity('session-100'),activity('session-101')]});
    expect(out.response.status).toBe(200);
    expect(out.payload).toMatchObject({success:true,imported:2,errors:0});
    expect(out.sessions.map(s=>s.provider_activity_id)).toEqual(['session-100','session-101']);
    expect(out.sessions.every(s=>s.source_provider==='garmin')).toBe(true);
  });
  it('deduplicates an exact existing provider ID',async()=>{
    const candidate=activity('session-100');
    const existing={date:candidate.date,sport:'running',duration_minutes:45,
      distance_km:8.1,source_provider:'garmin',provider_activity_id:'session-100'};
    const out=await invokeGarminHistory({activities:[activity('session-100')],existing:[existing]});
    expect(out.payload.imported).toBe(0);
    expect(out.bulk).not.toHaveBeenCalled();
  });
  it('counts only confirmed records and honestly reports incomplete database writes',async()=>{
    const out=await invokeGarminHistory({activities:[activity('session-100'),activity('session-101')],bulkMode:'partial'});
    expect(out.payload).toMatchObject({
      success:false,outcome:'partial',imported:1,write_uncertain:1,
    });
    expect(out.sessions).toHaveLength(1);
    expect(out.connectionUpdate).toHaveBeenCalledWith('garmin-conn-1',
      expect.objectContaining({last_error:expect.stringContaining('partially saved')}));
  });
  it('never counts a non-array bulk-write response as verified',async()=>{
    const out=await invokeGarminHistory({activities:[activity('session-100')],bulkMode:'unknown'});
    expect(out.payload).toMatchObject({
      success:false,outcome:'partial',imported:0,write_uncertain:1,
    });
  });
  it('fetches three valid Garmin pages and persists every distinct activity exactly once',async()=>{
    const base='https://garmin.test/activities';
    const out=await invokeGarminHistory({pages:{
      [base]:{activities:[activity('page-1')],next:'?cursor=2'},
      [base+'?cursor=2']:{activities:[activity('page-2')],next:'?cursor=3'},
      [base+'?cursor=3']:{activities:[activity('page-3')]},
    }});
    expect(out.payload).toMatchObject({
      success:true,outcome:'completed',imported:3,pages_fetched:3,
    });
    expect(out.sessions.map(s=>s.provider_activity_id)).toEqual(['page-1','page-2','page-3']);
    expect(out.bulk).toHaveBeenCalledTimes(1);
    expect(out.fetch).toHaveBeenCalledTimes(4); // three activity pages and recovery
  });
  it('does not persist any history if page two fails after page one is fetched',async()=>{
    const base='https://garmin.test/activities';
    const out=await invokeGarminHistory({pages:{
      [base]:{activities:[activity('page-1')],next:'?cursor=2'},
      [base+'?cursor=2']:new Response('service unavailable',{status:503}),
    }});
    expect(out.response.status).toBe(502);
    expect(out.payload).toMatchObject({success:false,outcome:'partial',imported:0});
    expect(out.sessions).toHaveLength(0);
    expect(out.bulk).not.toHaveBeenCalled();
  });
  it('does not import incomplete paginated activity listings as complete history',async()=>{
    const out=await invokeGarminHistory({activities:[activity('session-100')],next:'opaque-page-token'});
    expect(out.response.status).toBe(409);
    expect(out.payload).toMatchObject({success:false,outcome:'partial',imported:0});
    expect(out.bulk).not.toHaveBeenCalled();
  });
});

describe('Garmin authorization handler', () => {
  it('sends the matching verifier and updates an existing connection after consent', async () => {
    const out = await invokeGarminHistory({oauth:'success'});
    expect(out.response.status).toBe(200);
    expect(out.url?.searchParams.get('code_challenge_method')).toBe('S256');
    const body = out.fetch.mock.calls[0][1]?.body as URLSearchParams;
    const verifier = body.get('code_verifier')!;
    expect(out.url?.searchParams.get('code_challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(out.connectionUpdate).toHaveBeenCalledWith('garmin-conn-1', expect.objectContaining({access_token:'new-token',garmin_user_id:'provider-user-123'}));
  });
  it('leaves the previous connection intact if the Garmin account cannot be verified', async () => {
    const out = await invokeGarminHistory({oauth:'identity-unavailable'});
    expect(out.response.status).toBe(502);
    expect(await out.response.text()).toContain('Garmin account could not be verified');
    expect(out.fetch).toHaveBeenCalledWith('https://apis.garmin.com/wellness-api/rest/user/id', {
      headers:{Authorization:'Bearer new-token'}, redirect:'error',
    });
    expect(out.connectionUpdate).not.toHaveBeenCalled();
  });
  it('keeps the existing connection when Garmin rejects the exchange', async () => {
    const out = await invokeGarminHistory({oauth:'rejected'});
    expect(out.response.status).toBe(502);
    expect(out.connectionUpdate).not.toHaveBeenCalled();
  });
});

describe('Garmin browser returns', () => {
  it.each([
    ['', 'Garmin connection incomplete'],
    ['?code=synthetic-code', 'Garmin connection incomplete'],
    ['?state=old-attempt', 'Garmin connection incomplete'],
    ['?error=access_denied&error_description=private-provider-note', 'Garmin connection cancelled'],
  ])('renders a recovery page for return %j before using tokens', async (callbackQuery, title) => {
    const out = await invokeGarminHistory({callbackQuery});
    expect(out.response.status).toBe(400);
    expect(out.response.headers.get('content-type')).toContain('text/html');
    expect(out.response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(out.response.headers.get('cache-control')).toContain('no-store');
    const html = await out.response.text();
    expect(html).toContain(title);
    expect(html).toContain('https://trainpacelab.com/settings');
    expect(html).not.toMatch(/private-provider-note|untrusted\.example|synthetic-code|old-attempt/);
    expect(out.fetch).not.toHaveBeenCalled();
    expect(out.connectionUpdate).not.toHaveBeenCalled();
  });
});
