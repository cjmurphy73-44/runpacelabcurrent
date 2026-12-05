// base44/shared/garminSyncRunner.ts
// One athlete's Garmin pull: refresh the token, traverse the complete activity history,
// dedupe against what is already stored, batch-persist, recompute training load, then
// backfill recent daily recovery. Shared by garminSync (an athlete pressing Sync) and its
// scheduled sync_all loop, so both paths keep identical dedupe and persistence behaviour.

import { calcTrimp, normalizeSport } from './workoutIngest.ts';
import { resolveTimeInZone } from './hrZones.ts';
import { resolveActiveCalories } from './calories.ts';
import { normalizeGarminRecovery, ingestRecovery } from './recoveryIngest.ts';
import { recomputeCTLATLTSB } from './ctlRecalc.ts';
import { garminActivityId, isDuplicateGarminSession } from './garminActivityIdentity.ts';
import { persistCorosBatches } from './corosBatchPersistence.ts';
import { readExistingWorkoutDates } from './readExistingWorkoutDates.ts';
import { fetchCompleteGarminHistory, GarminHistoryPageError } from './garminHistoryPagination.ts';
import { garminConfig, refreshGarminToken } from './garminAuth.ts';

export async function syncGarminAthlete(base44, athlete, conn, lookbackDays) {
  const { apiBase, dataConfigured } = garminConfig();
  if (!dataConfigured) return { status: 503, body: { error: 'Garmin is not configured yet.' } };

  let accessToken;
  try {
    ({ accessToken } = await refreshGarminToken(conn, base44));
  } catch (e) {
    const needsReconnect = /reconnect/i.test(e.message);
    return {
      status: needsReconnect ? 409 : 502,
      body: { error: e.message, needs_reconnect: needsReconnect },
    };
  }

  const lookbackCutoff = lookbackDays === Infinity ? null : new Date(Date.now() - lookbackDays * 86400000);
  let imported = 0, errors = 0, recoveryImported = 0, writeUncertain = 0, pagesFetched = 0;
  let trainingLoadRefreshed = true;
  try {
    // Fully traverse same-origin Garmin continuation links before any athlete
    // data is changed. Malformed, oversized or looping history must not be
    // represented as complete and must never partially enter the write phase.
    const { activities, pages } = await fetchCompleteGarminHistory(`${apiBase}/activities`, accessToken);
    pagesFetched = pages;
    let list = activities;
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
    const existingByDate = await readExistingWorkoutDates(
      base44.asServiceRole.entities.WorkoutSession, athlete.id, pullDates,
    );

    const positiveOrNull = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

    for (const a of list) {
      const date = a.date || (a.start_time ? a.start_time.slice(0, 10) : null) || (a.timestamp ? a.timestamp.slice(0, 10) : null);
      const durationSeconds = Number(a.duration_seconds ?? a.duration ?? a.elapsed_time ?? 0);
      const durationMinutes = durationSeconds / 60 || Number(a.duration_minutes || 0);
      if (!date || isNaN(Date.parse(date)) || durationMinutes < 1 || durationMinutes > 1440) { errors++; continue; }
      const sport = normalizeSport(a.sport || a.activity_type || a.type);
      let distanceKm = Number(a.distance_km ?? 0); if (!distanceKm && a.distance_m) distanceKm = a.distance_m / 1000;
      const sameDay = existingByDate.get(date) || [];
      const candidate = { date, sport, duration_minutes: durationMinutes,
        distance_km: distanceKm, source_provider: 'garmin',
        provider_activity_id: garminActivityId(a) };
      if (sameDay.some(s => isDuplicateGarminSession(s, candidate)) ||
          toCreate.some(s => isDuplicateGarminSession(s, candidate))) continue;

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
        source_provider: 'garmin',
        provider_activity_id: candidate.provider_activity_id || undefined,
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
    // SDK acknowledgment alone is not proof that every historical session was
    // persisted. Reuse COROS's proven bounded write reconciliation contract.
    const persisted = await persistCorosBatches(toCreate,
      batch => base44.asServiceRole.entities.WorkoutSession.bulkCreate(batch));
    imported = persisted.imported;
    writeUncertain = persisted.uncertain;
    errors += persisted.failed + persisted.uncertain;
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
      last_error: errors > 0 ? 'Garmin history partially saved; retry after checking sessions.'
        : trainingLoadRefreshed ? '' : 'Workouts saved; training load could not be refreshed.',
    });
  } catch (e) {
    const paginationIssue = e instanceof GarminHistoryPageError;
    const message = paginationIssue
      ? `Garmin history is incomplete (${e.code}). No partial history was imported.`
      : 'Garmin historical sync failed. Existing workouts are unchanged unless a write was already confirmed.';
    await base44.asServiceRole.entities.GarminConnection.update(conn.id, { last_error: message }).catch(() => {});
    return {
      status: paginationIssue && !['page_unavailable'].includes(e.code) ? 409 : 502,
      body: { success: false, outcome: 'partial', imported,
        errors: errors + 1, write_uncertain: writeUncertain,
        error: message },
    };
  }
  const partial = errors > 0 || !trainingLoadRefreshed;
  return { status: 200, body: { success: !partial, outcome: partial ? 'partial' : 'completed',
    imported, errors, write_uncertain: writeUncertain, recovery_imported: recoveryImported,
    pages_fetched: pagesFetched, training_load_refreshed: trainingLoadRefreshed } };
}