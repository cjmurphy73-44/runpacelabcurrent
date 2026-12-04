import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { VALID_SPORTS, calcTrimp, normalizeSport, getOwnedAthlete } from '../../shared/workoutIngest.ts';
import { resolveTimeInZone } from '../../shared/hrZones.ts';
import { resolveActiveCalories } from '../../shared/calories.ts';
import { readGarminAuthorization, startGarminAuthorization } from '../../shared/garminPkce.ts';
import { garminConfig, garminRedirectUri, refreshGarminToken } from '../../shared/garminAuth.ts';
import { normalizeGarminRecovery, ingestRecovery } from '../../shared/recoveryIngest.ts';
import { getSyncLookbackDays } from '../../shared/syncLookback.ts';
import { recomputeCTLATLTSB } from '../../shared/ctlRecalc.ts';

import { verifiedAppOrigin } from '../../shared/verifiedAppOrigin.ts';

// OAuth configuration and token refresh live in shared/garminAuth.ts so the
// backfill function refetches stored activities with the same connection logic.
function requireConfig() {
  return garminConfig();
}

// Where the athlete's browser lands after consent. The X-Base44-App-Url header carries
// the public app origin; deriving it from req.url would strand them on the runtime host.
function appOrigin(req: Request): string {
  return verifiedAppOrigin(req.headers.get('X-Base44-App-Url'), garminRedirectUri());
}

function garminReturnPage(req: Request, title: string, message: string, status: number) {
  const origin = appOrigin(req);
  const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<body style="font-family:system-ui;padding:1.5rem;max-width:32rem;margin:auto;line-height:1.5">
<main><h1>${title}</h1><p>${message}</p>
<p><a href="${origin}/settings">Back to TrainPaceLab settings</a></p></main>
${status === 200 ? '<script>try{if(window.opener&&!window.opener.closed){window.close()}}catch{}</script>' : ''}
</body></html>`;
  return new Response(html, { status, headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
  } });
}

// Browser redirect: Garmin returns a code and the signed, expiring state. No user session (it's a redirect
// landing), so authenticate via state HMAC + resolve the owner from the athlete profile's created_by_id.
async function handleOAuthCallback(req, base44) {
  const u = new URL(req.url);
  const code = u.searchParams.get('code');
  const state = u.searchParams.get('state');
  if (u.searchParams.get('error') === 'access_denied') {
    return garminReturnPage(req, 'Garmin connection cancelled', 'Return to settings to try again when you’re ready.', 400);
  }
  if (u.searchParams.has('error') || !code || !state) {
    return garminReturnPage(req, 'Garmin connection incomplete', 'Return to settings and start Connect Garmin again. Keep the Garmin consent page open until it finishes.', 400);
  }

  const { clientId, clientSecret, tokenUrl, oauthConfigured } = requireConfig();
  if (!oauthConfigured) {
    return garminReturnPage(req, 'Garmin connection unavailable', 'Return to settings and try again later.', 503);
  }
  const authorization = await readGarminAuthorization(state, clientSecret);
  if (!authorization) {
    return garminReturnPage(req, 'Garmin connection expired', 'Start a new Garmin connection from settings.', 401);
  }
  const { athleteId, verifier } = authorization;

  const redirectUri = garminRedirectUri();
  const tokenRes = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret }),
  });
  if (!tokenRes.ok) {
    console.warn('Garmin token exchange rejected', { status: tokenRes.status });
    return garminReturnPage(req, 'Garmin could not finish connecting', 'Return to settings and start a new connection.', 502);
  }
  const tok = await tokenRes.json().catch(() => null);
  if (typeof tok?.access_token !== 'string' || !tok.access_token) {
    return garminReturnPage(req, 'Garmin could not finish connecting', 'Return to settings and start a new connection.', 502);
  }

  const athlete = await base44.asServiceRole.entities.AthleteProfile.get(athleteId).catch(() => null);
  if (!athlete) return garminReturnPage(req, 'Athlete profile unavailable', 'Sign in to TrainPaceLab and try connecting Garmin again.', 404);

  // Garmin's token response does not carry its API user ID. Push and ping
  // callbacks identify the athlete by this ID, so verify it before saving.
  const identityResponse = await fetch('https://apis.garmin.com/wellness-api/rest/user/id', {
    headers: { Authorization: `Bearer ${tok.access_token}` },
    redirect: 'error',
  }).catch(() => null);
  const identity = identityResponse?.ok ? await identityResponse.json().catch(() => null) : null;
  const garminUserId = typeof identity?.userId === 'string' ? identity.userId.trim() : '';
  if (!garminUserId || garminUserId.length > 256) {
    console.warn('Garmin account identity unavailable', { status: identityResponse?.status ?? null });
    return garminReturnPage(req, 'Garmin account could not be verified', 'Return to settings and start a new connection.', 502);
  }

  const now = new Date();
  const connections = base44.asServiceRole.entities.GarminConnection;
  const [existing] = await connections.filter({ athlete_id: athleteId });
  const tokens = {
    garmin_user_id: garminUserId,
    access_token: tok.access_token, refresh_token: tok.refresh_token || null,
    token_expires_at: new Date(now.getTime() + (Number(tok.expires_in) > 0 ? Number(tok.expires_in) : 3600) * 1000).toISOString(),
    status: 'connected', connected_at: now.toISOString(), last_error: '',
  };
  if (existing) {
    await connections.update(existing.id, tokens);
  } else {
    await connections.create({ ...tokens, athlete_id: athleteId, created_by_id: athlete.created_by_id, last_sync_at: null });
  }

  return garminReturnPage(req, 'Garmin connected', 'Return to TrainPaceLab to check your connection and sync your data.', 200);
}

async function handleAuthorize(req, base44) {
  const user = await base44.auth.me();
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const { clientId, clientSecret, authorizeUrl, oauthConfigured } = requireConfig();
  if (!oauthConfigured) return Response.json({ error: 'Garmin is not configured yet. Add GARMIN_CLIENT_ID and GARMIN_CLIENT_SECRET in your app secrets.' }, { status: 503 });
  const athlete = await getOwnedAthlete(base44, user.id);
  if (!athlete) return Response.json({ error: 'No athlete profile found' }, { status: 404 });
  const { state, challenge } = await startGarminAuthorization(athlete.id, clientSecret);
  const redirectUri = garminRedirectUri();
  const params = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: 'S256' });
  const url = `${authorizeUrl}?${params.toString()}`;
  console.log('Garmin authorize →', authorizeUrl, '| redirect_uri:', redirectUri);
  return Response.json({ authorize_url: url, redirect_uri: redirectUri });
}

async function handleStatus(base44) {
  const user = await base44.auth.me();
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const athlete = await getOwnedAthlete(base44, user.id);
  if (!athlete) return Response.json({ connected: false });
  const conns = await base44.asServiceRole.entities.GarminConnection.filter({ athlete_id: athlete.id });
  const c = conns[0];
  if (!c) return Response.json({ connected: false, needs_reconnect: false, status: 'disconnected' });
  return Response.json({
    connected: c.status === 'connected' && Boolean(c.access_token),
    // An expired/erroring grant must be surfaced as "reconnect", never as a silent failure.
    needs_reconnect: c.status === 'expired' || c.status === 'error',
    status: c.status,
    connected_at: c.connected_at || null,
    last_sync_at: c.last_sync_at || null,
    last_error: c.last_error || null,
  });
}

async function handleSyncHistorical(base44) {
  const user = await base44.auth.me();
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const { apiBase, dataConfigured } = requireConfig();
  if (!dataConfigured) return Response.json({ error: 'Garmin is not configured yet.' }, { status: 503 });
  const athlete = await getOwnedAthlete(base44, user.id);
  if (!athlete) return Response.json({ error: 'No athlete profile found' }, { status: 404 });
  const conns = await base44.asServiceRole.entities.GarminConnection.filter({ athlete_id: athlete.id });
  const conn = conns[0];
  if (!conn || !conn.access_token) return Response.json({ error: 'Garmin account not connected' }, { status: 409 });

  let accessToken = conn.access_token;
  try {
    ({ accessToken } = await refreshGarminToken(conn, base44));
  } catch (e) {
    return Response.json(
      { error: e.message, needs_reconnect: /reconnect/i.test(e.message) },
      { status: /reconnect/i.test(e.message) ? 409 : 502 },
    );
  }

  const lookbackDays = await getSyncLookbackDays(base44, user.id);
  const lookbackCutoff = lookbackDays === Infinity ? null : new Date(Date.now() - lookbackDays * 86400000);
  let imported = 0, errors = 0, recoveryImported = 0;
  let trainingLoadRefreshed = true;
  try {
    const res = await fetch(`${apiBase}/activities`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) { await base44.asServiceRole.entities.GarminConnection.update(conn.id, { last_error: `Historical fetch failed: ${res.status}` }); return Response.json({ error: `Historical fetch failed: ${res.status}` }, { status: 502 }); }
    const data = await res.json();
    let list = Array.isArray(data) ? data : (data.activities || data.items || data.data || []);
    if (lookbackCutoff) list = list.filter((a) => {
      const d = a.date || (a.start_time ? a.start_time.slice(0, 10) : null) || (a.timestamp ? a.timestamp.slice(0, 10) : null);
      return d && new Date(d) >= lookbackCutoff;
    });
    const restHr = athlete.resting_hr || 60, maxHr = athlete.max_heart_rate || 190;
    const toCreate = [];

    // Preload every session that could collide with this pull in one batched query.
    // The old per-activity filter() fired one list call per workout, which is what
    // tripped the platform's per-minute entity limit during a long backfill.
    const pullDates = [...new Set(list.map((a) =>
      a.date || (a.start_time ? String(a.start_time).slice(0, 10) : null) || (a.timestamp ? String(a.timestamp).slice(0, 10) : null)
    ).filter(Boolean))];
    const existingByDate = new Map<string, any[]>();
    for (let i = 0; i < pullDates.length; i += 100) {
      const rows = await base44.asServiceRole.entities.WorkoutSession.filter(
        { athlete_id: athlete.id, date: { $in: pullDates.slice(i, i + 100) } },
        'date',
        500,
      );
      for (const s of (Array.isArray(rows) ? rows : rows?.items || [])) {
        const bucket = existingByDate.get(s.date) || [];
        bucket.push(s);
        existingByDate.set(s.date, bucket);
      }
    }

    const positiveOrNull = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

    for (const a of list) {
      const date = a.date || (a.start_time ? a.start_time.slice(0, 10) : null) || (a.timestamp ? a.timestamp.slice(0, 10) : null);
      const durationSeconds = Number(a.duration_seconds ?? a.duration ?? a.elapsed_time ?? 0);
      const durationMinutes = durationSeconds / 60 || Number(a.duration_minutes || 0);
      if (!date || isNaN(Date.parse(date)) || durationMinutes < 1 || durationMinutes > 1440) { errors++; continue; }
      const sport = normalizeSport(a.sport || a.activity_type || a.type);
      let distanceKm = Number(a.distance_km ?? 0); if (!distanceKm && a.distance_m) distanceKm = a.distance_m / 1000;
      const sameDay = existingByDate.get(date) || [];
      const isDuplicate = (s) => s.sport === sport && Math.abs((s.duration_minutes || 0) - durationMinutes) < 1 && Math.abs((s.distance_km || 0) - distanceKm) < 0.1;
      if (sameDay.some(isDuplicate) || toCreate.some((s) => s.date === date && isDuplicate(s))) continue;

      const avgHr = Number(a.avg_heart_rate ?? a.average_heart_rate) || null;
      const maxHrRow = Number(a.max_heart_rate) || null;
      // Garmin's own active-calorie and ambient readings, when the account supplies them.
      const nativeKcal = positiveOrNull(a.active_kilocalories ?? a.activeCalories ?? a.calories);
      const temperatureC = positiveOrNull(a.average_temperature ?? a.avg_temperature ?? a.temperature_c);
      const humidityPct = positiveOrNull(a.humidity ?? a.average_humidity);
      const zoneResult = resolveTimeInZone({
        laps: [],
        avgHr,
        durationSeconds: Math.round(durationMinutes * 60),
        restHr,
        maxHr,
      });
      const energy = resolveActiveCalories({
        nativeKcal,
        durationMin: durationMinutes,
        avgHr,
        weightKg: athlete.weight_kg,
        age: athlete.age,
        sex: athlete.sex,
        temperatureC,
        humidityPct,
      });

      toCreate.push({
        athlete_id: athlete.id,
        created_by_id: athlete.created_by_id,
        date,
        sport,
        duration_minutes: Math.round(durationMinutes * 100) / 100,
        duration_seconds: Math.round(durationMinutes * 60),
        distance_km: Math.round(distanceKm * 100) / 100,
        avg_hr: avgHr || undefined,
        max_hr: maxHrRow || undefined,
        source_format: 'webhook',
        session_trimp: avgHr ? calcTrimp(durationMinutes, avgHr, restHr, maxHr, athlete.sex) : 0,
        load_source: avgHr ? 'summary' : 'none',
        zone_seconds: zoneResult.zone_seconds,
        zone_method: zoneResult.zone_method,
        zone_bounds_bpm: zoneResult.zone_bounds_bpm,
        temperature_c: temperatureC ?? undefined,
        humidity_pct: humidityPct ?? undefined,
        ...energy,
      });
    }
    for (let i = 0; i < toCreate.length; i += 500) await base44.asServiceRole.entities.WorkoutSession.bulkCreate(toCreate.slice(i, i + 500));
    imported = toCreate.length;
    if (imported) {
      const load = await recomputeCTLATLTSB(base44, athlete.id).catch(() => null);
      trainingLoadRefreshed = load?.success === true;
    }

    // Recovery backfill: pull recent daily summaries (sleep / HRV / resting HR / body battery /
    // stress / training readiness) through the same normalizer + ingest path used by live
    // webhook pushes, so newly-connected athletes get rolling baselines immediately instead of
    // waiting for pushes to accumulate. Best-effort — no-ops if the endpoint is unavailable.
    try {
      const rRes = await fetch(`${apiBase}/dailies`, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (rRes.ok) {
        const rData = await rRes.json();
        const dailies = Array.isArray(rData) ? rData : (rData.dailies || rData.items || rData.data || []);
        if (dailies.length) {
          const history = await base44.asServiceRole.entities.DailyMetrics.filter({ athlete_id: athlete.id }, '-date', 30);
          for (const d of dailies) {
            const normalized = normalizeGarminRecovery(d);
            if (!normalized) continue;
            try {
              const result = await ingestRecovery(base44, athlete.id, normalized, 'garmin', history);
              if (!result?.skipped) recoveryImported++;
            } catch { /* per-day best-effort */ }
          }
        }
      }
    } catch { /* recovery backfill is best-effort */ }

    await base44.asServiceRole.entities.GarminConnection.update(conn.id, {
      last_sync_at: new Date().toISOString(),
      last_error: trainingLoadRefreshed ? '' : 'Workouts saved; training load could not be refreshed.',
    });
  } catch (e) {
    await base44.asServiceRole.entities.GarminConnection.update(conn.id, { last_error: e.message });
    return Response.json({ error: e.message }, { status: 500 });
  }
  return Response.json({ success: true, imported, errors, recovery_imported: recoveryImported, training_load_refreshed: trainingLoadRefreshed });
}

async function handleDisconnect(base44) {
  const user = await base44.auth.me();
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  const athlete = await getOwnedAthlete(base44, user.id);
  if (!athlete) return Response.json({ success: true });
  const conns = await base44.asServiceRole.entities.GarminConnection.filter({ athlete_id: athlete.id });
  for (const c of conns) await base44.asServiceRole.entities.GarminConnection.delete(c.id);
  return Response.json({ success: true });
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const browserReturn = req.method === 'GET' && (!u.searchParams.get('action') ||
    ['code', 'state', 'error'].some(key => u.searchParams.has(key)));
  try {
    const base44 = createClientFromRequest(req);
    if (browserReturn) return await handleOAuthCallback(req, base44);
    const body = await req.json().catch(() => ({}));
    const action = body.action || u.searchParams.get('action');
    if (action === 'authorize') return await handleAuthorize(req, base44);
    if (action === 'status') return await handleStatus(base44);
    if (action === 'sync_historical') return await handleSyncHistorical(base44);
    if (action === 'disconnect') return await handleDisconnect(base44);
    return Response.json({ error: `Unknown action: ${action || '(none)'}` }, { status: 400 });
  } catch (error) {
    if (browserReturn) {
      console.warn('Garmin callback could not be completed');
      return garminReturnPage(req, 'Garmin could not finish connecting', 'Return to settings and start a new connection.', 502);
    }
    return Response.json({ error: error.message }, { status: 500 });
  }
});
