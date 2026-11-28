import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { getAuthorizedAthlete, isRecordId } from '../../shared/ownership.ts';
import { assertPaidPlan } from '../../shared/planGate.ts';
import { claimRateLimit } from '../../shared/rateLimit.ts';
import { validateAdjustments } from '../../shared/planValidation.ts';

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const { athlete_id, mode = 'preview', approved_adjustments } = (await req.json().catch(() => null)) ?? {};
    if (mode !== 'preview' && mode !== 'approve') return Response.json({ error: 'Invalid mode' }, { status: 400 });
    if (!isRecordId(athlete_id)) return Response.json({ error: 'athlete_id is required' }, { status: 400 });

    const athlete = await getAuthorizedAthlete(base44, user, athlete_id);
    if (!athlete || athlete.created_by_id !== user.id) return Response.json({ error: 'Athlete profile not found' }, { status: 404 });

    const gate = await assertPaidPlan(base44, user);
    if (!gate.ok) return Response.json({ error: 'Micro-adjustments require a Pro plan.', plan: gate.plan }, { status: 402 });

    const today = new Date().toISOString().slice(0, 10);
    const pending = await base44.asServiceRole.entities.TrainingPlanSession.filter({ athlete_id, status: 'pending' });
    const upcoming = pending
      .filter((s) => s.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 3);

    if (upcoming.length === 0) {
      return Response.json({ success: true, mode, message: 'No upcoming pending sessions to adjust', proposed: [], adjusted: [] });
    }

    // Approval is a separate, explicit athlete action. The client must show the
    // proposal before calling this path. Neither AI output nor a coach can approve.
    if (mode === 'approve') {
      if (!Array.isArray(approved_adjustments) || approved_adjustments.length === 0 || approved_adjustments.length > 3) {
        return Response.json({ error: 'An explicit, non-empty selection is required' }, { status: 400 });
      }
      const ids = approved_adjustments.map((a) => a?.id);
      if (new Set(ids).size !== ids.length) return Response.json({ error: 'Duplicate session ids' }, { status: 400 });
      // Avoid applying stale changes to a session updated since the preview.
      for (const adjustment of approved_adjustments) {
        const session = upcoming.find((s) => s.id === adjustment?.id);
        if (!session || adjustment.expected_date !== session.date ||
          adjustment.expected_duration_minutes !== session.prescribed_duration_minutes ||
          adjustment.expected_intensity_zone !== (session.prescribed_intensity_zone || '')) {
          return Response.json({ error: 'Plan changed; request a new proposal' }, { status: 409 });
        }
      }
      const validation = validateAdjustments(approved_adjustments, upcoming);
      if (validation.rejected.length || validation.accepted.length !== approved_adjustments.length) {
        return Response.json({ error: 'Invalid approved adjustment', rejected: validation.rejected }, { status: 400 });
      }
      if (!claimRateLimit(`micro-approval:${user.id}`, 10, 60 * 60_000)) {
        return Response.json({ error: 'Rate limit exceeded' }, { status: 429 });
      }
      // Base44 bulkUpdate is not transactional. Readback and recovery must be
      // verified in hosted acceptance before allowing this endpoint in staging.
      await base44.asServiceRole.entities.TrainingPlanSession.bulkUpdate(validation.accepted);
      return Response.json({ success: true, mode, adjusted: validation.accepted,
        warning: 'Confirm the updated schedule before relying on these changes.' });
    }

    // Never accept client-supplied load or readiness as measured evidence.
    const tsb = typeof athlete.current_tsb === 'number' && Number.isFinite(athlete.current_tsb)
      ? athlete.current_tsb : null;
    const recentBiometrics = (await base44.asServiceRole.entities.BiometricTelemetry.filter({ athlete_id: athlete_id }, '-date', 3))
      .map((b) => ({ date: b.date, hrv_ms: b.hrv_ms, sleep_score: b.sleep_score }));

    if (!claimRateLimit(`micro-adjustment:${user.id}`, 10, 60 * 60_000)) {
      return Response.json({ error: 'Rate limit exceeded' }, { status: 429 });
    }

    const llmResult = await base44.integrations.Core.InvokeLLM({
      prompt: `Athlete's recorded Training Stress Balance (TSB/Form) is ${tsb === null ? 'unavailable' : tsb}. TSB is a modelled estimate, not a diagnosis. If unavailable or recovery context is sparse, propose conservative no-change options and state uncertainty. Here are the next ${upcoming.length} prescribed training sessions: ${JSON.stringify(upcoming.map((s) => ({ id: s.id, date: s.date, sport: s.sport, duration: s.prescribed_duration_minutes, zone: s.prescribed_intensity_zone })))}. Here is the athlete's past 3 days of recovery telemetry (most recent first): ${JSON.stringify(recentBiometrics)}. If TSB is very negative (below -20), the athlete is overly fatigued: reduce duration and/or intensity zone for these sessions. If TSB is strongly positive (above +25), the athlete is very fresh and can hold or slightly increase load. Otherwise keep sessions mostly unchanged. IMPORTANT SAFETY OVERRIDE: if recent HRV is notably depressed compared to other days in this telemetry, or sleep_score falls below 60, you MUST downscale any planned high-intensity (Z4/Z5) sessions in the next 3 days to low-intensity active recovery (Z1/Z2), reduce duration accordingly, and write a rationale that explicitly cites the low HRV/sleep as the physiological reason for the override. Return an adjustment for every session id listed.`,
      response_json_schema: {
        type: 'object',
        properties: {
          adjustments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                new_duration_minutes: { type: 'number' },
                new_intensity_zone: { type: 'string' },
                rationale: { type: 'string' },
              },
              required: ['id', 'new_duration_minutes', 'rationale'],
            },
          },
          summary: { type: 'string' },
        },
        required: ['adjustments', 'summary'],
      },
    });

    // AI proposals are advisory only. Return a reviewable snapshot and never
    // write sessions, messages or athlete data in preview mode.
    const candidates = Array.isArray(llmResult?.adjustments) ? llmResult.adjustments : [];
    const validation = validateAdjustments(candidates, upcoming);
    const proposed = validation.accepted.map((change) => {
      const session = upcoming.find((s) => s.id === change.id);
      return {
        id: change.id,
        date: session.date,
        sport: session.sport,
        expected_date: session.date,
        expected_duration_minutes: session.prescribed_duration_minutes,
        expected_intensity_zone: session.prescribed_intensity_zone || '',
        new_duration_minutes: change.prescribed_duration_minutes,
        new_intensity_zone: change.prescribed_intensity_zone || session.prescribed_intensity_zone || '',
        rationale: change.rationale_text,
        provenance: ['athlete_plan', 'recorded_tsb_if_available', 'recent_biometrics_if_available'],
        confidence: 'limited',
      };
    });
    return Response.json({ success: true, mode: 'preview', requires_athlete_approval: true,
      proposed, rejected: validation.rejected,
      summary: typeof llmResult?.summary === 'string' ? llmResult.summary : '',
      evidence_limits: ['Recovery records may be missing or sparse.',
        'Modelled TSB is not a direct measure of fatigue.',
        'No schedule changes occur unless the athlete explicitly approves.'] });
  } catch (error) {
    return Response.json({ error: 'Request could not be completed' }, { status: 500 });
  }
});
