import { createClientFromRequest } from 'npm:@base44/sdk@0.8.40';
import { num, clampHr, toDateKey, parseLlmResult, flagLowConfidenceFields } from '../../shared/ocrHelpers.ts';
import { getAuthorizedAthlete, getOwnedAthlete } from '../../shared/ownership.ts';
import { assertPaidPlan } from '../../shared/planGate.ts';
import { claimAiAllowance } from '../../shared/aiGuard.ts';
import { bindAthleteUpload, signedUrlForFile } from '../../shared/privateFiles.ts';

// Sport recognition is shared with every other ingest path so an OCR pass labels a
// session the same way a watch sync does.
import { VALID_WORKOUT_SPORTS as VALID_SPORTS, normalizeSport } from '../../shared/workoutSports.ts';

function mapActivityToSport(raw) {
  if (!raw || typeof raw !== 'string') return { sport: 'other', raw: null };
  const s = raw.trim().toLowerCase();
  if (!s) return { sport: 'other', raw: null };
  return { sport: normalizeSport(s), raw: s };
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const { file_uri, athlete_id: requestedAthleteId } = body;

    // Screenshots are personal athlete data and are stored privately. Only a private
    // storage reference is accepted: an arbitrary caller-supplied URL could point at
    // any host, so it is refused outright.
    if (!file_uri || typeof file_uri !== 'string' || /^https?:\/\//i.test(file_uri)) {
      return Response.json(
        { error: 'Invalid parameters', details: { file_uri: 'a private upload reference is required' } },
        { status: 400 },
      );
    }

    const athlete = requestedAthleteId
      ? await getAuthorizedAthlete(base44, user, requestedAthleteId)
      : await getOwnedAthlete(base44, user.id);
    if (!athlete) return Response.json({ error: 'No athlete profile found' }, { status: 404 });

    // Bind the upload to this athlete before reading it. A reference already owned by
    // another athlete is rejected, so one athlete's screenshot cannot be OCR'd (or
    // attached to a session) by someone else.
    const binding = await bindAthleteUpload(base44, {
      athleteId: athlete.id,
      fileUri: file_uri,
      kind: 'workout_screenshot',
      userId: user.id,
    });
    if (!binding.ok) return Response.json({ error: binding.reason || 'Upload not allowed' }, { status: 403 });

    // Screenshot import is a Pro feature (ocr_import). The frontend gate only hides
    // the control; this is the enforced boundary that protects model credits.
    const gate = await assertPaidPlan(base44, user);
    if (!gate.ok) {
      return Response.json({ error: 'Screenshot import requires a Pro plan.', plan: gate.plan }, { status: 402 });
    }

    const allowance = await claimAiAllowance(base44, {
      action: 'parse_workout_screenshot',
      athleteId: athlete.id,
      userId: user.id,
    });
    if (!allowance.ok) {
      return Response.json({ error: 'Screenshot OCR limit reached for today. Try again tomorrow.' }, { status: 429 });
    }

    const prompt = [
      'You are a precise workout-screenshot OCR engine.',
      'Extract the activity metrics shown in the image and return ONLY a JSON object (no prose, no markdown fences) with these fields:',
      '- activity_type: normalized to exactly one of running|trail_running|walking|hiking|cycling|mountain_biking|e_bike|swimming|rowing|kayaking|cross_country_skiing|downhill_skiing|snowboarding|strength|yoga|elliptical|stair_climbing|tennis|soccer|climbing|boxing|triathlon|other',
      '- start_time: the activity start as ISO 8601 datetime if visible (e.g. "2026-08-01T07:30:00"); otherwise an empty string',
      '- duration_seconds: total duration in seconds as a number',
      '- distance_km: distance in kilometers as a number (0 if not applicable, e.g. strength)',
      '- avg_pace_sec_km: average pace in seconds per km as a number (0 if not shown / not applicable)',
      '- avg_hr: average heart rate in bpm as an integer (0 if not shown)',
      '- max_hr: max heart rate in bpm as an integer (0 if not shown)',
      '- avg_power: average power in watts as a number (0 if not shown)',
      '- elevation_gain_m: elevation gain in meters as a number (0 if not shown)',
      '- confidence_score: your overall OCR confidence from 0.0 to 1.0',
      '- flagged_fields: array of field names whose value could not be read confidently',
      'If the image is not a workout/activity screenshot, set confidence_score to 0 and activity_type to other.',
    ].join('\n');

    const response_json_schema = {
      type: 'object',
      properties: {
        activity_type: { type: 'string' },
        start_time: { type: 'string' },
        duration_seconds: { type: 'number' },
        distance_km: { type: 'number' },
        avg_pace_sec_km: { type: 'number' },
        avg_hr: { type: 'integer' },
        max_hr: { type: 'integer' },
        avg_power: { type: 'number' },
        elevation_gain_m: { type: 'number' },
        confidence_score: { type: 'number' },
        flagged_fields: { type: 'array', items: { type: 'string' } },
      },
      required: ['activity_type', 'duration_seconds', 'distance_km', 'confidence_score', 'flagged_fields'],
    };

    const llmRes = await base44.asServiceRole.integrations.Core.InvokeLLM({
      prompt,
      file_urls: [file_uri],
      response_json_schema,
    });

    const parsed = parseLlmResult(llmRes);

    const flagged = new Set(Array.isArray(parsed.flagged_fields) ? parsed.flagged_fields.map((f) => String(f)) : []);

    // --- Heuristics -----------------------------------------------------------
    // 1. Activity → sport enum; flag if the raw label didn't map cleanly.
    const { sport, raw: rawActivity } = mapActivityToSport(parsed.activity_type);
    if (!rawActivity || sport === 'other') flagged.add('activity_type');

    // 2. Clamp heart rate to 30–230 bpm; flag any value that was outside the band.
    const rawAvgHr = num(parsed.avg_hr, null);
    const rawMaxHr = num(parsed.max_hr, null);
    const avg_hr = clampHr(parsed.avg_hr);
    const max_hr = clampHr(parsed.max_hr);
    if (rawAvgHr !== null && (rawAvgHr < 30 || rawAvgHr > 230)) flagged.add('avg_hr');
    if (rawMaxHr !== null && (rawMaxHr < 30 || rawMaxHr > 230)) flagged.add('max_hr');

    // 3. Validate pace against distance/duration; flag if >20% off the computed sec/km.
    const duration_seconds = Math.max(0, Math.round(num(parsed.duration_seconds, 0)));
    const distance_km = Math.max(0, num(parsed.distance_km, 0));
    const avg_pace_sec_km = num(parsed.avg_pace_sec_km, null);
    if (avg_pace_sec_km !== null && avg_pace_sec_km > 0 && distance_km > 0 && duration_seconds > 0) {
      const expected = duration_seconds / distance_km;
      if (expected > 0 && Math.abs(avg_pace_sec_km - expected) / expected > 0.2) flagged.add('avg_pace_sec_km');
    }

    // 4. Clamp confidence to [0,1]; when overall confidence is low (<0.85) flag every
    //    populated numeric field so the verification modal highlights them in amber.
    const confidence = flagLowConfidenceFields(
      parsed,
      ['duration_seconds', 'distance_km', 'avg_pace_sec_km', 'avg_hr', 'max_hr', 'avg_power', 'elevation_gain_m'],
      flagged,
    );

    const start_time = typeof parsed.start_time === 'string' && parsed.start_time ? parsed.start_time : null;
    const today = new Date().toISOString().slice(0, 10);
    const date = toDateKey(start_time) || today;

    const avg_power = num(parsed.avg_power, null);
    const elevation_gain_m = num(parsed.elevation_gain_m, null);

    // Short-lived signed URL purely so the review dialog can show the athlete their
    // own screenshot. Nothing durable is returned or stored.
    const preview_url = await signedUrlForFile(base44, file_uri, 300).catch(() => null);

    return Response.json({
      athlete_id: athlete.id,
      image_url: preview_url,
      activity_type: sport,
      raw_activity_type: rawActivity || (typeof parsed.activity_type === 'string' ? parsed.activity_type : null),
      start_time,
      date,
      duration_seconds,
      distance_km: Math.round(distance_km * 100) / 100,
      avg_pace_sec_km: avg_pace_sec_km !== null && avg_pace_sec_km > 0 ? Math.round(avg_pace_sec_km * 100) / 100 : null,
      avg_hr: avg_hr ?? null,
      max_hr: max_hr ?? null,
      avg_power: avg_power !== null && avg_power > 0 ? Math.round(avg_power * 10) / 10 : null,
      elevation_gain_m: elevation_gain_m !== null && elevation_gain_m > 0 ? Math.round(elevation_gain_m) : null,
      confidence_score: Math.round(confidence * 100) / 100,
      flagged_fields: [...flagged],
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}