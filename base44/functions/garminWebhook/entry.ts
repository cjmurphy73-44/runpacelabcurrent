import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { waitUntil } from 'base44:runtime';
import { VALID_SPORTS, calcTrimp, normalizeSport } from '../../shared/workoutIngest.ts';
import { parseFitWithLaps } from '../../shared/workoutParsers.ts';
import { resolveTimeInZone } from '../../shared/hrZones.ts';
import { resolveActiveCalories } from '../../shared/calories.ts';
import { isGarminHealthSummary, normalizeGarminRecovery, ingestRecovery } from '../../shared/recoveryIngest.ts';
import { assertSafeFileUrl } from '../../shared/urlGuard.ts';
import { constantTimeEqual } from '../../shared/crypto.ts';
import { recomputeCTLATLTSB } from '../../shared/ctlRecalc.ts';
import { automaticWorkoutInsightsEnabled, runPostWorkoutEvaluation } from '../../shared/postWorkoutAI.ts';
import { archiveLongImportedRecording } from '../../shared/importedRecordingArchive.ts';
import { MAX_STREAM_SAMPLES } from '../../shared/streamValidity.ts';
import { summarizeSensorCoverage } from '../../shared/recordingWindows.js';
import { isCompleteCorosFit } from '../../shared/corosRecordingArchive.ts';
import { resolveSessionLoad } from '../../shared/loadModel.ts';
import { readBoundedProviderFit } from '../../shared/providerFitDownload.ts';
import { garminActivityId, isDuplicateGarminSession } from '../../shared/garminActivityIdentity.ts';

function env(name) { try { return Deno.env.get(name) || ''; } catch { return ''; } }

// Garmin Health push-notification receiver. Garmin posts activity/summary
// payloads to this callback (configured in the Garmin Partner portal). The
// push is authenticated by an X-Garmin-Signature == GARMIN_WEBHOOK_SECRET.
// Each event runs through the WebhookEvent idempotency log (C-19) before ingest.
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const webhookSecret = env('GARMIN_WEBHOOK_SECRET');
    if (!webhookSecret) return Response.json({ error: 'GARMIN_WEBHOOK_SECRET not configured' }, { status: 503 });
    const sig = req.headers.get('x-garmin-signature') || req.headers.get('x-garmin-health-signature');
    if (!sig || !constantTimeEqual(sig, webhookSecret)) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));

    // Resolve the athlete: prefer garmin_user_id → GarminConnection, else body.athlete_id.
    let athleteId = null, connection = null;
    const mapUid = body.user_id || body.garmin_user_id || body.userId;
    if (mapUid) {
      const conns = await base44.asServiceRole.entities.GarminConnection.filter({ garmin_user_id: String(mapUid) });
      if (conns[0]) { connection = conns[0]; athleteId = connection.athlete_id; }
    }
    if (!athleteId && body.athlete_id) athleteId = body.athlete_id;
    if (!athleteId) return Response.json({ error: 'Could not resolve athlete from Garmin payload' }, { status: 400 });

    // Garmin Health summary payload (sleep / HRV / resting HR / body battery / stress) — distinct
    // from an activity push. Route to the recovery ingestion path, which auto-overrides manual
    // entries, computes the holistic TrainPaceLab readiness, and returns within the 2s window
    // (no CTL/ATL recalc — recovery does not change training load).
    if (isGarminHealthSummary(body)) {
      const normalized = normalizeGarminRecovery(body);
      if (!normalized) return Response.json({ error: 'Could not parse Garmin Health summary' }, { status: 400 });
      const athlete = await base44.asServiceRole.entities.AthleteProfile.get(athleteId).catch(() => null);
      if (!athlete) return Response.json({ error: 'Athlete profile not found' }, { status: 404 });
      const history = await base44.asServiceRole.entities.DailyMetrics.filter({ athlete_id: athleteId }, '-date', 30);
      try {
        const result = await ingestRecovery(base44, athleteId, normalized, 'garmin', history);
        if (connection) await base44.asServiceRole.entities.GarminConnection.update(connection.id, { last_sync_at: new Date().toISOString(), last_error: '' });
        return Response.json({ success: true, recovery: true, ...result });
      } catch (e) {
        return Response.json({ error: e.message }, { status: 500 });
      }
    }

    const activity = body.activity || body.workout || body;
    let summary = null, sourceFormat = 'webhook', fitStream = [], fitLaps = [];
    let originalFitBytes = null;
    if (body.fit_file_url || activity.fit_file_url) {
      try {
        const fitUrl = body.fit_file_url || activity.fit_file_url;
        const urlCheck = assertSafeFileUrl(fitUrl);
        if (!urlCheck.ok) return Response.json({ error: 'fit_file_url not allowed' }, { status: 400 });
        const r = await fetch(fitUrl);
        if (r.ok) {
          // Parse the full FIT (not just its summary) so the push carries a real
          // second-by-second stream — that is what makes true time-in-zone possible.
          const downloaded = await readBoundedProviderFit(r);
          const parsed = downloaded ? parseFitWithLaps(downloaded) : null;
          if (parsed) {
            summary = {
              ...parsed.summary,
              derived_date: activity.date
                || (activity.start_time ? String(activity.start_time).slice(0, 10) : null)
                || new Date().toISOString().slice(0, 10),
            };
            fitStream = parsed.stream || [];
            fitLaps = parsed.laps || [];
            if (isCompleteCorosFit(downloaded)) originalFitBytes = downloaded;
            sourceFormat = 'fit';
          }
        }
      } catch { /* fall through to JSON summary */ }
    }
    if (!summary) {
      const dur = Number(activity.duration_seconds ?? activity.duration ?? 0);
      const distRaw = activity.distance_km ?? (activity.distance_meters ? activity.distance_meters / 1000 : null);
      summary = {
        derived_date: activity.date || (activity.start_time ? activity.start_time.slice(0, 10) : null),
        sport: normalizeSport(activity.sport || activity.activity_type),
        duration_seconds: dur,
        distance_km: distRaw !== null ? Math.round(distRaw * 100) / 100 : (Number(activity.distance_km) || null),
        avg_hr: Number(activity.avg_heart_rate ?? activity.average_heart_rate) || null,
        max_hr: Number(activity.max_heart_rate) || null,
      };
    }

    const date = summary.derived_date;
    const durationMinutes = summary.duration_seconds ? summary.duration_seconds / 60 : Number(activity.duration_minutes || 0);
    if (!date || isNaN(Date.parse(date)) || durationMinutes < 1 || durationMinutes > 1440) return Response.json({ error: 'Invalid activity: missing date or duration out of range' }, { status: 400 });
    if (new Date(date) > new Date(Date.now() + 24 * 3600 * 1000)) return Response.json({ error: 'date cannot be in the future' }, { status: 400 });
    const sport = VALID_SPORTS.includes(summary.sport) ? summary.sport : 'running';
    const distanceKm = summary.distance_km || 0;
    const providerActivityId = garminActivityId(activity);

    // Native device telemetry wins: Garmin reports active kilocalories from its own
    // on-device model, and ambient temperature/humidity when the device measured them.
    const positiveOrNull = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
    const nativeKcal = positiveOrNull(activity.active_kilocalories ?? activity.activeCalories ?? activity.calories ?? body.active_kilocalories);
    const temperatureC = positiveOrNull(activity.average_temperature ?? activity.avg_temperature ?? activity.temperature_c);
    const humidityPct = positiveOrNull(activity.humidity ?? activity.average_humidity);

    const athlete = await base44.asServiceRole.entities.AthleteProfile.get(athleteId).catch(() => null);
    if (!athlete) return Response.json({ error: 'Athlete profile not found' }, { status: 404 });

    // Idempotency (C-19): Garmin retries pushes.
    const eventId = providerActivityId ? `garmin:${athleteId}:${providerActivityId}`
      : `garmin:${athleteId}:${date}:${sport}:${Math.round(durationMinutes * 100)}:${Math.round(distanceKm * 100)}`;
    try {
      const seen = await base44.asServiceRole.entities.WebhookEvent.filter({ event_id: eventId });
      if (seen.length > 0) return Response.json({ success: true, skipped: true, idempotent: true });
    } catch { /* fail open */ }

    const existing = await base44.asServiceRole.entities.WorkoutSession.filter({ athlete_id: athleteId, date });
    if (existing.some((s) => isDuplicateGarminSession(s, {
      date, sport, duration_minutes: durationMinutes, distance_km: distanceKm,
      source_provider: 'garmin', provider_activity_id: providerActivityId,
    }))) {
      try { await base44.asServiceRole.entities.WebhookEvent.create({ event_id: eventId, provider: 'generic', athlete_id: athleteId, outcome: 'skipped_duplicate' }); } catch {}
      return Response.json({ success: true, skipped: true });
    }

    const restHr = athlete.resting_hr || 60, maxHr = athlete.max_heart_rate || summary.max_hr || 190;
    const zoneResult = resolveTimeInZone({
      stream: fitStream,
      laps: fitLaps,
      avgHr: summary.avg_hr,
      durationSeconds: Math.round(durationMinutes * 60),
      restHr,
      maxHr,
    });
    const energy = resolveActiveCalories({
      nativeKcal,
      durationMin: durationMinutes,
      avgHr: summary.avg_hr,
      weightKg: athlete.weight_kg,
      age: athlete.age,
      sex: athlete.sex,
      temperatureC,
      humidityPct,
    });
    const sessionLoad = resolveSessionLoad({
      stream: fitStream, durationSeconds: Math.round(durationMinutes * 60),
      avgHr: summary.avg_hr, restHr, maxHr, sex: athlete.sex,
    });
    const storedStream = fitStream.length > 0 && fitStream.length <= 3600
      ? fitStream.map((p) => ({ time: p.time, heart_rate: p.heart_rate, altitude: p.altitude, distance: p.distance, cadence: p.cadence, speed: p.speed, power: p.power }))
      : undefined;

    const session = await base44.asServiceRole.entities.WorkoutSession.create({
      athlete_id: athleteId,
      created_by_id: athlete.created_by_id,
      source_provider: 'garmin',
      provider_activity_id: providerActivityId || undefined,
      date,
      sport,
      duration_minutes: Math.round(durationMinutes * 100) / 100,
      duration_seconds: Math.round(durationMinutes * 60),
      distance_km: distanceKm,
      avg_hr: summary.avg_hr || undefined,
      max_hr: summary.max_hr || undefined,
      source_format: sourceFormat,
      session_trimp: sessionLoad.session_trimp,
      load_source: sessionLoad.load_source,
      load_coverage_pct: sessionLoad.load_coverage_pct,
      ...(summarizeSensorCoverage(fitStream, Math.round(durationMinutes * 60)) ? { power_coverage_pct: summarizeSensorCoverage(fitStream, Math.round(durationMinutes * 60)).power_pct } : {}),
      zone_seconds: zoneResult.zone_seconds,
      zone_method: zoneResult.zone_method,
      zone_bounds_bpm: zoneResult.zone_bounds_bpm,
      temperature_c: temperatureC ?? undefined,
      humidity_pct: humidityPct ?? undefined,
      ...energy,
      streams: storedStream,
      laps: fitLaps.length > 0 ? fitLaps : undefined,
    });

    const sampleCount = fitStream.length;
    const recordingArchive = sampleCount > MAX_STREAM_SAMPLES && env('GARMIN_FIT_ARCHIVE_WRITES') !== 'enabled'
      ? { state: 'unavailable', reason: 'provider_archive_disabled' }
      : await archiveLongImportedRecording({
      archive: base44.asServiceRole.entities.WorkoutOriginalRecording,
      workoutStore: base44.asServiceRole.entities.WorkoutSession,
    }, {
      session, ownerUserId: athlete.created_by_id, format: 'fit',
      bytes: originalFitBytes, sampleCount,
    });
    if (recordingArchive.state === 'unavailable') {
      console.warn('Garmin original recording not durably archived:', recordingArchive.reason);
    }
    try { await base44.asServiceRole.entities.WebhookEvent.create({ event_id: eventId, provider: 'generic', athlete_id: athleteId, workout_session_id: session.id, outcome: 'created' }); } catch {}
    try { await recomputeCTLATLTSB(base44, athleteId); } catch {}
    if (automaticWorkoutInsightsEnabled()) {
      waitUntil(runPostWorkoutEvaluation(base44, session.id, athleteId).catch(() => console.warn('Garmin workout insight failed')));
    }
    if (connection) await base44.asServiceRole.entities.GarminConnection.update(connection.id, {
      last_sync_at: new Date().toISOString(),
      last_error: recordingArchive.state === 'unavailable'
        ? 'Workout saved, but the full original recording could not be archived.' : '',
    });

    return Response.json({ success: true, workout_session_id: session.id,
      original_recording_archive: recordingArchive.state,
      original_recording_archive_reason: recordingArchive.reason,
      outcome: recordingArchive.state === 'unavailable' ? 'saved_recording_incomplete' : 'completed' });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});