import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { parseFitWithLaps, parseTcx, parseCsv, tryParseSummaryCsv, summarizeStream, SOURCE_PRIORITY, parseAssetFile } from '../../shared/workoutParsers.ts';
import { calcTrimp, calcRTSS, computeNgpSeries, computeDecouplingAndEF } from '../../shared/physiology.ts';
import { resolveSessionLoad } from '../../shared/loadModel.ts';
import { cyclingNormalization, buildAthleteStateSummary } from '../../shared/athleteState.ts';
import { reconcileStreams, recomputePhysiology, dominantFileType } from '../../shared/streamReconcile.ts';
import { resolveTimeInZone } from '../../shared/hrZones.ts';
import { resolveActiveCalories } from '../../shared/calories.ts';
import { bindAthleteUpload, resolveStoredFileUrl } from '../../shared/privateFiles.ts';
import { assertOwnsAthlete } from '../../shared/ownership.ts';
import { reportError } from '../../shared/errorReport.ts';
import { checkImportAllowance } from '../../shared/importLimit.ts';
import { isWorkoutSport } from '../../shared/workoutSports.ts';
import { inlineWorkoutStream } from '../../shared/streamValidity.ts';
import { recomputeCTLATLTSB } from '../../shared/ctlRecalc.ts';
import { archiveLongImportedRecording } from '../../shared/importedRecordingArchive.ts';
import { summarizeSensorCoverage } from '../../shared/recordingWindows.js';

Deno.serve(async (req) => {
  const base44 = createClientFromRequest(req);
  try {
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const { athlete_id, file_uri, file_url, file_name, sport, date } = await req.json();
    if (!athlete_id || (!file_uri && !file_url) || !file_name || !date) {
      return Response.json({ error: 'athlete_id, file_uri, file_name and date are required' }, { status: 400 });
    }
    if (sport && !isWorkoutSport(sport)) {
      return Response.json({ error: 'Invalid workout sport' }, { status: 400 });
    }
    if (new Date(date) > new Date()) {
      return Response.json({ error: 'date cannot be in the future' }, { status: 400 });
    }

    // Free-tier daily import cap, enforced server-side (paid plans and admins are uncapped).
    if (!(await assertOwnsAthlete(base44, user, athlete_id))) return Response.json({ error: 'Not your athlete profile' }, { status: 403 });

    // Recordings are private athlete data. A private upload reference is bound to this
    // athlete on first use and rejected if it already belongs to someone else; a legacy
    // https URL is still accepted for records created before uploads moved to private
    // storage, and both are resolved to a short-lived fetch URL here.
    if (file_uri) {
      const binding = await bindAthleteUpload(base44, {
        athleteId: athlete_id,
        fileUri: file_uri,
        kind: 'workout_file',
        userId: user.id,
      });
      if (!binding.ok) return Response.json({ error: binding.reason || 'Upload not allowed' }, { status: 403 });
    }
    const storedRef = file_uri || file_url;
    const resolved = await resolveStoredFileUrl(base44, storedRef);
    if (!resolved.ok) return Response.json({ error: 'Uploaded file could not be accessed' }, { status: 400 });

    const allowance = await checkImportAllowance(base44, user, athlete_id);
    if (!allowance.ok) {
      return Response.json({ error: `Free plan limit reached: ${allowance.limit} file imports per day. Upgrade to Pro for unlimited imports.`, code: 'import_limit_reached' }, { status: 429 });
    }

    const fileRes = await fetch(resolved.url);
    if (!fileRes.ok) return Response.json({ error: 'Could not fetch uploaded file' }, { status: 400 });

    const lowerName = file_name.toLowerCase();
    let parsedResult = null;
    let originalBytes = null;
    let fileType = 'csv';
    if (lowerName.endsWith('.fit')) {
      fileType = 'fit';
      originalBytes = new Uint8Array(await fileRes.arrayBuffer());
      parsedResult = parseFitWithLaps(originalBytes);
    } else if (lowerName.endsWith('.tcx')) {
      fileType = 'tcx';
      const originalText = await fileRes.text();
      originalBytes = new TextEncoder().encode(originalText);
      parsedResult = parseTcx(originalText);
    } else if (lowerName.endsWith('.csv')) {
      fileType = 'csv';
      const text = await fileRes.text();

      // Summary-CSV path: a multi-row whole-activity history export. Each row is its
      // own session — unchanged bulk-create flow, no assets, no reconciliation.
      const summaryRows = tryParseSummaryCsv(text);
      if (summaryRows) {
        const athlete = await base44.entities.AthleteProfile.get(athlete_id);
        if (!athlete) return Response.json({ error: 'Athlete profile not found' }, { status: 404 });
        if (!(await assertOwnsAthlete(base44, user, athlete_id))) return Response.json({ error: 'Not your athlete profile' }, { status: 403 });

        const restHr = athlete.resting_hr || 60;
        const profileMaxHr = athlete.max_heart_rate;
        const sessionSport = sport || 'running';

        const existingForDedup = await base44.entities.WorkoutSession.filter({ athlete_id });
        const existingByDate = {};
        for (const s of existingForDedup) (existingByDate[s.date] ||= []).push(s);
        const isDuplicateRow = (row) => (existingByDate[row.date || date] || []).some((s) =>
          s.sport === sessionSport &&
          Math.abs((s.duration_minutes || 0) - row.duration_minutes) < 1 &&
          Math.abs((s.distance_km || 0) - (row.distance_km || 0)) < 0.1
        );
        const dedupedRows = summaryRows.filter((row) => !isDuplicateRow(row));
        const skippedDuplicates = summaryRows.length - dedupedRows.length;

        const sessionsToCreate = dedupedRows.map((row) => {
          const maxHr = profileMaxHr || row.max_hr || 190;
          const sessionTrimp = row.avg_hr ? calcTrimp(row.duration_minutes, row.avg_hr, restHr, maxHr, athlete.sex) : 0;
          return {
            athlete_id,
            date: row.date || date,
            sport: sessionSport,
            duration_minutes: row.duration_minutes,
            duration_seconds: row.duration_seconds,
            distance_km: row.distance_km || 0,
            avg_hr: row.avg_hr || undefined,
            max_hr: row.max_hr || undefined,
            source_format: 'csv',
            raw_file_url: storedRef,
            session_trimp: sessionTrimp,
          };
        });

        if (sessionsToCreate.length === 0) {
          return Response.json({ success: true, imported_sessions_count: 0, skipped_duplicates: skippedDuplicates, affected_dates: [] });
        }

        const created = await base44.entities.WorkoutSession.bulkCreate(sessionsToCreate);
        const affectedDates = [...new Set(created.map((s) => s.date))];

        const load = await recomputeCTLATLTSB(base44, athlete_id).catch(() => null);
        return Response.json({
          success: true, imported_sessions_count: created.length, skipped_duplicates: skippedDuplicates,
          affected_dates: affectedDates, training_load_refreshed: load?.success === true,
        });
      }

      parsedResult = parseCsv(text);
    } else {
      return Response.json({ error: 'Unsupported file type, only .fit, .tcx and .csv are supported' }, { status: 400 });
    }

    if (!parsedResult) return Response.json({ error: 'Could not parse any telemetry from file' }, { status: 400 });
    // One uploaded file must represent one workout. Do not bind an immutable
    // original containing multiple activities to a single workout identity.
    if (parsedResult.identity?.activityCount > 1) {
      return Response.json({ error: 'This file contains multiple activities. Export or import individual workouts separately.' }, { status: 422 });
    }
    const { summary: parsed, stream, laps: parsedLaps } = parsedResult;

    const durationMinutes = parsed.duration_minutes || 0;
    const distanceKm = parsed.distance_km || 0;
    if (durationMinutes < 1 || (distanceKm <= 0 && durationMinutes <= 0)) {
      return Response.json({ error: 'File discarded: invalid record (zero distance/duration or under 60 seconds)' }, { status: 400 });
    }

    const athlete = await base44.entities.AthleteProfile.get(athlete_id);
    if (!athlete) return Response.json({ error: 'Athlete profile not found' }, { status: 404 });
    if (!(await assertOwnsAthlete(base44, user, athlete_id))) return Response.json({ error: 'Not your athlete profile' }, { status: 403 });

    const restHr = athlete.resting_hr || 60;
    const maxHr = athlete.max_heart_rate || parsed.max_hr || 190;
    const sessionSport = sport || 'running';

    // Multi-file compatibility: if a matching session already exists for this date/sport/
    // duration/distance, ATTACH this file as a new WorkoutAsset instead of rejecting it.
    // Reconciliation unifies the streams/laps under strict priority, then ONLY the derived
    // physiology (EF/decoupling) is refreshed — load (TRIMP/TSS/CTL/ATL) is never re-added.
    const existingSessions = await base44.entities.WorkoutSession.filter({ athlete_id, date });
    const matchingSessions = existingSessions.filter((s) =>
      s.sport === sessionSport &&
      Math.abs((s.duration_minutes || 0) - durationMinutes) < 1 &&
      Math.abs((s.distance_km || 0) - distanceKm) < 0.1
    );
    // Ambiguous same-day, same-distance sessions must never silently receive
    // another workout's file or immutable original recording.
    if (matchingSessions.length > 1) {
      return Response.json({ error: 'More than one workout matches this file. Open the intended workout and attach its original recording directly.' }, { status: 409 });
    }
    const match = matchingSessions[0];

    if (match) {
      const nowIso = new Date().toISOString();

      // Record the incoming asset row (parsed in memory already).
      await base44.entities.WorkoutAsset.create({
        session_id: match.id,
        athlete_id,
        file_url: storedRef,
        file_name,
        file_type: fileType,
        source_priority: SOURCE_PRIORITY[fileType],
        parsing_status: 'parsed',
        uploaded_at: nowIso,
      });

      // Gather every bound asset + its re-parsed stream/laps so reconciliation runs over
      // the full set, not just the new file.
      const allAssets = await base44.entities.WorkoutAsset.filter({ session_id: match.id });
      const assetPayloads = [];
      for (const a of allAssets) {
        // The file we just parsed is already in memory — avoid fetching/parsing it again.
        if (a.file_url === storedRef) {
          assetPayloads.push({ fileType: a.file_type, stream, laps: parsedLaps || [] });
          continue;
        }
        // Assets store a private reference, so resolve it to a short-lived URL first.
        const assetUrl = await resolveStoredFileUrl(base44, a.file_url);
        if (!assetUrl.ok) continue;
        const reparsed = await parseAssetFile(fetch, { ...a, file_url: assetUrl.url });
        if (reparsed) assetPayloads.push(reparsed);
      }

      const { masterStream, masterLaps } = reconcileStreams(assetPayloads);

      // Re-derive physiology from the unified master stream (never load).
      const physio = recomputePhysiology(masterStream, match.sport, match.duration_minutes || durationMinutes, match.avg_hr ?? parsed.avg_hr ?? null);
      const incomingPhysio = recomputePhysiology(masterStream.length ? masterStream : stream, sessionSport, match.duration_minutes || durationMinutes, match.avg_hr ?? parsed.avg_hr ?? null);

      // Dominant source format reflects which asset type actually produced the master stream.
      const dominant = dominantFileType(assetPayloads) || fileType;

      // Re-derive the zone distribution from the reconciled master stream now that a
      // higher-priority asset may have supplied second-by-second HR.
      const masterZones = resolveTimeInZone({
        stream: masterStream,
        laps: masterLaps,
        avgHr: match.avg_hr ?? parsed.avg_hr ?? null,
        durationSeconds: match.duration_seconds || parsed.duration_seconds || Math.round((match.duration_minutes || durationMinutes) * 60),
        restHr,
        maxHr,
      });

      const update = {
        source_format: dominant,
        efficiency_factor: physio.efficiency_factor ?? incomingPhysio.efficiency_factor ?? undefined,
        aerobic_decoupling: physio.aerobic_decoupling ?? incomingPhysio.aerobic_decoupling ?? undefined,
        zone_seconds: masterZones.zone_seconds,
        zone_method: masterZones.zone_method,
        zone_bounds_bpm: masterZones.zone_bounds_bpm,
      };

      // Calories: only fill in when the session has none. A device-reported value is
      // never replaced by an estimate when a second file is attached.
      if (!match.active_calories) {
        Object.assign(update, resolveActiveCalories({
          durationMin: match.duration_minutes || durationMinutes,
          avgHr: match.avg_hr ?? parsed.avg_hr ?? null,
          weightKg: athlete.weight_kg,
          age: athlete.age,
          sex: athlete.sex,
          temperatureC: match.temperature_c,
          humidityPct: match.humidity_pct,
        }));
      }

      // Refresh laps from the reconciled set (keep existing if none reconciled).
      if (masterLaps.length > 0) update.laps = masterLaps;

      // Invalidate the old inline cache when the reconciled stream no longer fits.
      if (masterStream.length > 0) {
        Object.assign(update, { streams: inlineWorkoutStream(masterStream) ?? [] });
        const sensorCoverage = summarizeSensorCoverage(masterStream, match.duration_seconds || match.duration_minutes * 60);
        if (sensorCoverage) update.power_coverage_pct = sensorCoverage.power_pct;
      }

      // Backfill only previously-null summary metrics from the reconciled stream — never
      // overwrite values the athlete already has, and never touch session_trimp/session_tss.
      const ms = summarizeStream(masterStream);
      if (!match.avg_hr && ms?.avg_hr) update.avg_hr = ms.avg_hr;
      if (!match.max_hr && ms?.max_hr) update.max_hr = ms.max_hr;
      if (!match.avg_power && ms?.avg_power) update.avg_power = ms.avg_power;
      if (!match.avg_cadence && ms?.avg_cadence) update.avg_cadence = ms.avg_cadence;
      if (!match.distance_km && ms?.distance_km) update.distance_km = ms.distance_km;

      const updatedSession = await base44.entities.WorkoutSession.update(match.id, update);
      // The same immutable archive path also serves a second FIT/TCX file
      // attached to a uniquely matched, previously incomplete workout.
      let recordingArchive = { state: 'not_required', reason: 'original_already_present_or_inline' };
      if (!match.original_recording_sha256 && stream.length > 3600) {
        recordingArchive = await archiveLongImportedRecording({
          archive: base44.asServiceRole.entities.WorkoutOriginalRecording,
          workoutStore: base44.asServiceRole.entities.WorkoutSession,
        }, {
          session: match, ownerUserId: user.id, format: fileType,
          bytes: originalBytes, sampleCount: stream.length,
        });
        if (recordingArchive.state === 'verified' && updatedSession) {
          updatedSession.original_recording_sha256 = recordingArchive.original_recording_sha256;
        }
      }

      // ZERO-DELTA LOAD GUARD: deliberately do NOT invoke calculateDailyTRIMP or
      // recalculateCTLATLTSB — the session's training load was already counted on the
      // first asset. Attaching a second format enriches the stream/laps only.
      return Response.json({
        success: true, attached: true, workout_session_id: match.id, workout_session: updatedSession,
        duration_minutes: match.duration_minutes, session_tss: match.session_tss,
        original_recording_archive: recordingArchive.state,
        original_recording_archive_reason: recordingArchive.reason,
      });
    }

    // First-upload path: create the session + its first WorkoutAsset, then count load once.
    let aerobic_decoupling = null;
    let efficiency_factor = null;
    let avg_ngp = null;
    if (sessionSport === 'running') {
      const ngpSeries = computeNgpSeries(stream);
      ({ aerobic_decoupling, efficiency_factor, avg_ngp } = computeDecouplingAndEF(ngpSeries, durationMinutes, parsed.avg_hr));
    } else if (sessionSport === 'cycling') {
      const powerSeries = stream
        .filter((p) => typeof p.power === 'number' && typeof p.time === 'number')
        .map((p) => ({ time: p.time, ngp: p.power, hr: p.heart_rate ?? null }));
      ({ aerobic_decoupling, efficiency_factor } = computeDecouplingAndEF(powerSeries, durationMinutes, parsed.avg_hr));
    }

    let sessionTrimp = 0;
    let sessionTss = 0;
    let loadSource: string = 'none';
    let loadCoverage = 0;
    const loadSeconds = parsed.duration_seconds || Math.round(durationMinutes * 60);

    // Cycling's own convention: Coggan Normalized Power (30 s rolling average,
    // 4th power, 4th root) → TSS against FTP. When usable power exists it is the
    // primary load, so the HR impulse is not double-counted into the day. It is
    // integrated from the stream, so it is measured.
    if (sessionSport === 'cycling') {
      const bike = cyclingNormalization(stream, athlete.ftp_watts, loadSeconds);
      if (bike) {
        sessionTss = bike.tss;
        loadSource = 'stream';
      }
    }

    // Every other case resolves through the one load engine: the per-second integral when
    // the file carries a verified stream, otherwise the average-HR estimate, labelled.
    if (loadSource === 'none') {
      const resolved = resolveSessionLoad({
        stream,
        durationSeconds: loadSeconds,
        avgHr: parsed.avg_hr,
        restHr,
        maxHr,
        sex: athlete.sex,
      });
      sessionTrimp = resolved.session_trimp;
      loadSource = resolved.load_source;
      loadCoverage = resolved.load_coverage_pct;
      if (!sessionTrimp && sessionSport === 'running' && athlete.functional_threshold_pace_ms && avg_ngp) {
        sessionTss = calcRTSS(parsed.duration_seconds, avg_ngp, athlete.functional_threshold_pace_ms);
        loadSource = 'stream';
      }
    }

    // True time-in-zone from the parsed stream (or laps), anchored to this athlete's
    // own Karvonen boundaries — never from a fixed %-of-max table.
    const zoneResult = resolveTimeInZone({
      stream,
      laps: parsedLaps,
      avgHr: parsed.avg_hr,
      durationSeconds: parsed.duration_seconds || Math.round(durationMinutes * 60),
      restHr,
      maxHr,
    });

    // Uploaded files carry no device calorie field, so this is always the labelled
    // estimate path (no ambient data available from a file).
    const energy = resolveActiveCalories({
      durationMin: durationMinutes,
      avgHr: parsed.avg_hr,
      weightKg: athlete.weight_kg,
      age: athlete.age,
      sex: athlete.sex,
    });

    const session = await base44.entities.WorkoutSession.create({
      athlete_id,
      date,
      sport: sessionSport,
      duration_minutes: durationMinutes,
      duration_seconds: parsed.duration_seconds || Math.round(durationMinutes * 60),
      distance_km: distanceKm,
      avg_hr: parsed.avg_hr || undefined,
      max_hr: parsed.max_hr || undefined,
      avg_power: parsed.avg_power || undefined,
      avg_cadence: parsed.avg_cadence || undefined,
      source_format: fileType,
      raw_file_url: storedRef,
      session_trimp: sessionTrimp,
      session_tss: sessionTss,
      load_source: loadSource,
      load_coverage_pct: loadCoverage,
      ...(summarizeSensorCoverage(stream, parsed.duration_seconds || Math.round(durationMinutes * 60)) ? { power_coverage_pct: summarizeSensorCoverage(stream, parsed.duration_seconds || Math.round(durationMinutes * 60)).power_pct } : {}),
      efficiency_factor: efficiency_factor ?? undefined,
      aerobic_decoupling: aerobic_decoupling ?? undefined,
      zone_seconds: zoneResult.zone_seconds,
      zone_method: zoneResult.zone_method,
      zone_bounds_bpm: zoneResult.zone_bounds_bpm,
      ...energy,
      laps: (parsedLaps && parsedLaps.length > 0) ? parsedLaps : undefined,
      streams: inlineWorkoutStream(stream),
    });

    // Long FIT/TCX imports cannot fit in WorkoutSession.streams. Preserve their
    // original bytes in the existing private checksum-verified archive when
    // eligible; an archive failure never masquerades as a complete stream.
    const recordingArchive = await archiveLongImportedRecording({
      archive: base44.asServiceRole.entities.WorkoutOriginalRecording,
      workoutStore: base44.asServiceRole.entities.WorkoutSession,
    }, {
      session, ownerUserId: user.id, format: fileType,
      bytes: originalBytes, sampleCount: stream.length,
    });
    if (recordingArchive.state === 'verified') {
      session.original_recording_sha256 = recordingArchive.original_recording_sha256;
    }

    // The session also carries raw_file_url. An asset can be refetched if the
    // private archive was unavailable, without inflating recording coverage.
    const [asset, load] = await Promise.allSettled([
      base44.entities.WorkoutAsset.create({
        session_id: session.id,
        athlete_id,
        file_url: storedRef,
        file_name,
        file_type: fileType,
        source_priority: SOURCE_PRIORITY[fileType],
        parsing_status: 'parsed',
        uploaded_at: new Date().toISOString(),
      }),
      recomputeCTLATLTSB(base44, athlete_id),
    ]);

    // Deterministic state handed back to the caller (and recomputed identically
    // inside the AI evaluation before any prose is written).
    const stateSummary = await buildAthleteStateSummary(base44, session).catch(() => null);

    return Response.json({
      success: true, workout_session: session, workout_session_id: session.id,
      duration_minutes: session.duration_minutes, session_tss: session.session_tss,
      attached: false, athlete_state_summary: stateSummary,
      original_recording_archive: recordingArchive.state,
      original_recording_archive_reason: recordingArchive.reason,
      asset_registered: asset.status === 'fulfilled' && Boolean(asset.value?.id),
      training_load_refreshed: load.status === 'fulfilled' && load.value.success,
    });
  } catch (error) {
    try { await reportError(base44, { source: 'ingestWorkoutFile', message: error.message, stack: error.stack, severity: 'High' }); } catch {}
    return Response.json({ error: error.message }, { status: 500 });
  }
});