// @vitest-environment node
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

let bundled: string | null = null;
async function invokeGarminOAuth(options: {
  oauth?: 'success' | 'rejected' | 'identity-unavailable';
  callbackQuery?: string;
  scheduledSyncRole?: "admin" | "user";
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
  const owner = {id:'owner-test-1', role:options.scheduledSyncRole ?? 'user'};
  const athlete = {id:'athlete-test-1',created_by_id:owner.id,resting_hr:55,max_heart_rate:190,weight_kg:70};
  const connection = {id:'garmin-conn-1',athlete_id:athlete.id,access_token:'synthetic-access'};
  const connectionUpdate=vi.fn(async ()=>({}));
  const entities={
    User:{get:vi.fn(async()=>owner)},
    AthleteProfile:{filter:vi.fn(async()=>[athlete]),get:vi.fn(async()=>athlete)},
    GarminConnection:{filter:vi.fn(async()=>[connection]),update:connectionUpdate},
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
    throw Error('Unexpected provider endpoint');
  });
  let handler:any;
  runInNewContext(bundled,{
    base44,fetch,Request,Response,URL,URLSearchParams,TextEncoder,TextDecoder,crypto,Uint8Array,ArrayBuffer,
    Date,btoa,console:{warn:vi.fn(),error:vi.fn(),log:vi.fn()},
    Deno:{serve:(fn:any)=>{handler=fn;},env:{get:()=>''}},
  });
  if (options.scheduledSyncRole) {
    const response = await handler(new Request('https://test.example/garminSync', {
      method: 'POST', body: JSON.stringify({action:'sync_all'}),
    }));
    return {response, connectionUpdate, fetch};
  }
  if (options.callbackQuery !== undefined) {
    const response = await handler(new Request('https://test.example/garminSync' + options.callbackQuery, {
      headers: {'X-Base44-App-Url':'https://untrusted.example'},
    }));
    return {response,connectionUpdate,fetch};
  }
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
  return {response,connectionUpdate,fetch,url};
}

describe('Garmin browser returns', () => {
  it.each([
    ['', 'Garmin connection incomplete'],
    ['?code=synthetic-code', 'Garmin connection incomplete'],
    ['?state=old-attempt', 'Garmin connection incomplete'],
    ['?error=access_denied&error_description=private-provider-note', 'Garmin connection cancelled'],
  ])('renders a recovery page for return %j before using tokens', async (callbackQuery, title) => {
    const out = await invokeGarminOAuth({callbackQuery});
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

it("uses PKCE and verifies the account before updating the existing connection", async () => {
  const out = await invokeGarminOAuth({oauth: "success"});
  expect(out.response.status).toBe(200);
  const body = out.fetch.mock.calls[0][1]?.body as URLSearchParams;
  expect(body.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(out.connectionUpdate).toHaveBeenCalledWith("garmin-conn-1", expect.objectContaining({
    garmin_user_id: "provider-user-123", status: "connected",
  }));
});

it.each(["rejected", "identity-unavailable"] as const)("preserves the existing connection when Garmin is %s", async (oauth) => {
  const out = await invokeGarminOAuth({oauth});
  expect(out.response.status).toBe(502);
  expect(out.connectionUpdate).not.toHaveBeenCalled();
});

it.each([["admin",409],["user",403]] as const)("keeps scheduled Garmin sync off for %s before any provider request", async (scheduledSyncRole,status) => {
  const out=await invokeGarminOAuth({scheduledSyncRole});
  expect(out.response.status).toBe(status);
  expect(out.fetch).not.toHaveBeenCalled();
  expect(out.connectionUpdate).not.toHaveBeenCalled();
});
