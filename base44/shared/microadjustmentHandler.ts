import {isRecordId} from './ownership.ts';
import {resolveAthleteIntelligenceOwner} from './resolveAthleteIntelligenceOwner.ts';
import { assertPaidPlan } from './planGate.ts';
import { claimRateLimit } from './rateLimit.ts';
import { validateAdjustments } from './planValidation.ts';
import { validateAthleteApproval } from './athletePlanApproval.ts';
import { buildCoachingEvidence } from './coachingEvidence.ts';
import { buildAdaptationBlock } from './athleteAdaptation.ts';
import { proposeAdaptation } from './adaptiveProposal.ts';
import { readAthleteRecoveryHistory, readAthleteWorkoutHistory } from './athleteUnderstanding.ts';
import { readScopedAthleteRows } from './readScopedAthleteRows.ts';
import { signPlanProposal, verifyPlanProposal } from './planProposalSignature.ts';

export async function handleMicroadjustment(base44: any, req: Request, config: { signingKey?: string; allowWrites?: boolean } = {}) {
  try {
    if (req.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(key => !['athlete_id','mode','approved_adjustments','reflection_workout_id','consent_to_rpe','source'].includes(key))) {
      return Response.json({ error: 'Invalid request' }, { status: 400 });
    }
    const { athlete_id, mode = 'preview', approved_adjustments } = body;
    if (mode !== 'preview' && mode !== 'approve') return Response.json({ error: 'Invalid mode' }, { status: 400 });
    // Two evidence sources share one signed approval path. 'adaptation' is the
    // deterministic multi-week assessment; it never calls a model.
    if (body.source !== undefined && body.source !== 'adaptation') {
      return Response.json({ error: 'Invalid source' }, { status: 400 });
    }
    const source = body.source === 'adaptation' ? 'adaptation' : 'model';
    if (source === 'adaptation' && mode !== 'preview') {
      return Response.json({ error: 'Adaptation proposals are preview only' }, { status: 400 });
    }
    if (!isRecordId(athlete_id)) return Response.json({ error: 'athlete_id is required' }, { status: 400 });
    const reflectionRequested=body.reflection_workout_id!==undefined||body.consent_to_rpe!==undefined;
    if(reflectionRequested&&(mode!=='preview'||!isRecordId(body.reflection_workout_id)||
       body.consent_to_rpe!==true))
      return Response.json({error:'Explicit one-time RPE consent is required'},{status:400});

    // The exact persisted verified profile link is the same owner contract
    // used by athlete intelligence. A coach assignment alone is not enough.
    const athlete=await resolveAthleteIntelligenceOwner(base44,user,athlete_id).catch(()=>null);
    if(!athlete)return Response.json({error:'Athlete profile not found'},{status:404});

    const signingKey = config.signingKey ?? (globalThis as any).Deno?.env?.get?.('PLAN_APPROVAL_SIGNING_KEY') ?? '';
    // Backend approval remains off until real hosted ownership, concurrency,
    // mutation and readback acceptance has been independently completed.
    // A signing key alone must never activate production plan writes.
    const writesEnabled = config.allowWrites === true; // Only explicit trusted test fixture; production entry sets false.
    const gate = await assertPaidPlan(base44, user);
    if (!gate.ok) return Response.json({ error: 'Micro-adjustments require a Pro plan.', plan: gate.plan }, { status: 402 });

    let consentedRpe: {perceived_effort:number;sport:string;date:string}|null=null;
    if(reflectionRequested){
      // Explicit per-request sharing of the RPE alone. No notes, no persistent
      // AI consent and no plan mutations during preview.
      const reflectionStore=base44.asServiceRole.entities.AthleteSessionReflection;
      if(!reflectionStore?.filter)return Response.json({error:'Reflection source unavailable'},{status:503});
      const workout=await base44.asServiceRole.entities.WorkoutSession.get(body.reflection_workout_id).catch(()=>null);
      if(!workout||workout.id!==body.reflection_workout_id||workout.athlete_id!==athlete_id)
        return Response.json({error:'Reflection workout not found'},{status:404});
      let saved: any;
      try{
        const response=await reflectionStore.filter({workout_id:workout.id,
          athlete_id,user_id:user.id},'-created_date',2);
        const rows=Array.isArray(response)?response:response?.data;
        if(!Array.isArray(rows)||rows.length>1||
          rows.some((row:any)=>!row||!isRecordId(row.id)||
            row.workout_id!==workout.id||row.athlete_id!==athlete_id||
            row.user_id!==user.id))
          return Response.json({error:'Reflection could not be verified'},{status:503});
        saved=rows[0];
      }catch{return Response.json({error:'Reflection source unavailable'},{status:503});}
      if(!saved||!Number.isInteger(saved.perceived_effort)||
         saved.perceived_effort<1||saved.perceived_effort>10)
        return Response.json({error:'Saved effort rating unavailable'},{status:409});
      consentedRpe={perceived_effort:saved.perceived_effort,
        sport:typeof workout.sport==='string'?workout.sport.slice(0,40):'unknown',
        date:typeof workout.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(workout.date)?
          workout.date:'not_recorded'};
    }

    const today = new Date().toISOString().slice(0, 10);
    const pending = await base44.asServiceRole.entities.TrainingPlanSession.filter({ athlete_id, status: 'pending' });
    const upcoming = pending
      .filter((s) => s.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 3);

    if (upcoming.length === 0) {
      if (mode === 'approve') {
        return Response.json({ error: 'No pending sessions remain. Refresh the plan before approving.', state: 'stale_session' }, { status: 409 });
      }
      return Response.json({ success: true, mode: 'preview', approval_available: false, requires_athlete_approval: true, reflection_rpe_included:Boolean(consentedRpe),reflection_notes_excluded:true, message: 'No upcoming pending sessions to adjust', proposed: [], adjusted: [] });
    }

    // Approval is a separate, explicit athlete action. The client must show the
    // proposal before calling this path. Neither AI output nor a coach can approve.
    if (mode === 'approve') {
      if (!writesEnabled) return Response.json({
        error: 'Plan approvals are not enabled. Preview is read-only.',
        state: 'approval_not_enabled',
      }, { status: 503 });
      if (!signingKey || signingKey.length < 32) return Response.json({ error: 'Approval not configured' }, { status: 503 });
      if (!Array.isArray(approved_adjustments) || !(await Promise.all(approved_adjustments.map(
        a => verifyPlanProposal(signingKey, user.id, athlete_id, a)))).every(Boolean)) {
        return Response.json({ error: 'Proposal missing, altered or expired; preview again' }, { status: 409 });
      }
      const approval = validateAthleteApproval(approved_adjustments, upcoming);
      if (!approval.ok) {
        return Response.json({ error: approval.reason }, { status: approval.reason === 'stale_session' ? 409 : 400 });
      }
      if (!claimRateLimit(`micro-approval:${user.id}`, 10, 60 * 60_000)) {
        return Response.json({ error: 'Rate limit exceeded' }, { status: 429 });
      }
      // Base44 bulkUpdate is not transactional. Readback and recovery must be
      // verified in hosted acceptance before allowing this endpoint in staging.
      await base44.asServiceRole.entities.TrainingPlanSession.bulkUpdate(approval.updates);
      // Base44 bulk updates are not atomic. Never claim success without a
      // direct owner-scoped readback of every modified session.
      const checked = await Promise.all(approval.updates.map(async update => {
        const row = await base44.asServiceRole.entities.TrainingPlanSession.get(update.id);
        return row?.athlete_id === athlete_id && row?.id === update.id &&
          row?.status === 'modified' &&
          row?.prescribed_duration_minutes === update.prescribed_duration_minutes &&
          (!update.prescribed_intensity_zone ||
            row?.prescribed_intensity_zone === update.prescribed_intensity_zone);
      }));
      if (!checked.every(Boolean)) return Response.json({
        error: 'Plan update could not be fully verified. Reload the schedule and contact support before retrying.',
        state: 'verification_failed',
      }, { status: 503 });
      return Response.json({ success: true, mode, adjusted: approval.updates,
        warning: 'Changes were read back from your schedule.' });
    }

    // Athlete-scoped, bounded readings. Never query private journal entities.
    const earliest = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    const entities = base44.asServiceRole.entities;
    let workouts: any[], recovery: any[];
    try {
      [workouts, recovery] = await Promise.all([
        readAthleteWorkoutHistory(entities, athlete_id, earliest, today),
        readAthleteRecoveryHistory(entities, athlete_id, earliest, today),
      ]);
    } catch {
      return Response.json({ state: 'unavailable', reason: 'athlete_history_unavailable' }, { status: 503 });
    }
    const evidence = buildCoachingEvidence(workouts, recovery, today);
    if (evidence.state === 'unavailable') {
      return Response.json({ state: 'unavailable', reason: 'athlete_evidence_unavailable' }, { status: 503 });
    }

    if (!claimRateLimit(`micro-adjustment:${user.id}`, 10, 60 * 60_000)) {
      return Response.json({ error: 'Rate limit exceeded' }, { status: 429 });
    }

    let adaptationProposal: any = null;
    if (source === 'adaptation') {
      const planHistory = await readScopedAthleteRows(
        entities.TrainingPlanSession,
        athlete_id,
        new Date(Date.now() - 56 * 86_400_000).toISOString().slice(0, 10),
        ['status', 'prescribed_duration_minutes', 'prescribed_intensity_zone', 'sport'],
        1000,
        new Date(Date.now() + 28 * 86_400_000).toISOString().slice(0, 10),
      ).catch(() => null);
      if (!Array.isArray(planHistory)) {
        return Response.json({ state: 'unavailable', reason: 'plan_history_unavailable' }, { status: 503 });
      }
      const adaptation = buildAdaptationBlock({
        athleteId: athlete_id,
        asOf: today,
        tier: athlete.training_tier_preference || null,
        sessions: workouts,
        metrics: recovery,
        planSessions: planHistory,
        hasActivePlan: pending.length > 0,
      });
      adaptationProposal = proposeAdaptation({
        adaptation,
        upcoming,
        today,
        tier: athlete.training_tier_preference || null,
        startCtl: adaptation.load?.ctl ?? null,
        startAtl: adaptation.load?.atl ?? null,
        tauFitness: athlete.ctl_time_constant_days ?? null,
        tauFatigue: athlete.atl_time_constant_days ?? null,
        primarySport: adaptation.performance?.sport ?? null,
      });
    }

    const llmResult = source === 'adaptation' ? null : await base44.integrations.Core.InvokeLLM({
      prompt: `You are an endurance coach. Use ONLY the following deterministic, owner-scoped observations. All observations are descriptive, and uncertainty must be stated. Do not diagnose illness, injury, hormone state or overtraining. Never infer an athlete's menstrual data, private health journal, or unrecorded sessions. If there is insufficient relevant evidence, propose no change. Avoid progression increases on weak evidence. Do not assume sleep or HRV changes cause fatigue. Return a bounded suggestion for each session, with rationale grounded in actual present observations.\nEVIDENCE: ${JSON.stringify(evidence)}\nCONSENTED ATHLETE RPE (one-time, subjective report not measured readiness): ${consentedRpe ? JSON.stringify(consentedRpe) : 'not provided'}\nA reported RPE alone does not diagnose fatigue, injury or adaptation. No private athlete note is supplied; do not infer one.\nUPCOMING SESSIONS: ${JSON.stringify(upcoming.map(s => ({ id:s.id,date:s.date,sport:s.sport,duration:s.prescribed_duration_minutes,zone:s.prescribed_intensity_zone })))}\nNo automatic changes are authorized. Athlete must review and approve separately.`,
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
    const candidates = source === 'adaptation'
      ? (adaptationProposal?.proposals ?? []).map((item: any) => ({
          id: item.id,
          new_duration_minutes: item.proposed.duration_minutes,
          new_intensity_zone: item.proposed.intensity_zone,
          rationale: item.reason,
        }))
      : Array.isArray(llmResult?.adjustments) ? llmResult.adjustments : [];
    const validation = validateAdjustments(candidates, upcoming);
    const proposedUnsigned = validation.accepted.map((change) => {
      const session = upcoming.find((s) => s.id === change.id);
      return {
        id: change.id, date: session.date, sport: session.sport,
        expected_date: session.date,
        expected_duration_minutes: session.prescribed_duration_minutes,
        expected_intensity_zone: session.prescribed_intensity_zone || '',
        new_duration_minutes: change.prescribed_duration_minutes,
        new_intensity_zone: change.prescribed_intensity_zone || session.prescribed_intensity_zone || '',
        rationale: change.rationale_text,
        provenance: ['recorded_workouts', 'recorded_daily_metrics', 'athlete_plan'],
        confidence: evidence.confidence,
      };
    });
    // The proposal's explanation travels with the signed change, but only the
    // canonical fields are signed, so display metadata cannot alter the approval.
    const proposedWithMeta = source === 'adaptation' && adaptationProposal
      ? proposedUnsigned.map((item) => {
          const meta = (adaptationProposal.proposals ?? []).find((entry: any) => entry.id === item.id);
          return {
            ...item,
            source: 'adaptation',
            change_kind: meta?.change_kind ?? null,
            original: meta?.original ?? null,
            proposed_change: meta?.proposed ?? null,
            reason: meta?.reason ?? item.rationale,
            expected_benefit: meta?.expected_benefit ?? null,
            trade_offs: meta?.trade_offs ?? [],
            limitations: meta?.limitations ?? [],
            expected_consequences: meta?.expected_consequences ?? null,
            alternatives_considered: meta?.alternatives_considered ?? [],
            confidence: meta?.confidence ?? adaptationProposal.confidence,
          };
        })
      : proposedUnsigned;
    const approvalAvailable = writesEnabled && signingKey.length >= 32;
    const proposed = await Promise.all(proposedWithMeta.map(async proposal => ({
      ...proposal,
      ...(approvalAvailable ? await signPlanProposal(signingKey, user.id, athlete_id, proposal) : {}),
    })));
    return Response.json({ success: true, mode: 'preview', requires_athlete_approval: true, approval_available: approvalAvailable, evidence,
      proposed, rejected: validation.rejected,
      reflection_rpe_included:Boolean(consentedRpe),
      reflection_notes_excluded:true,
      summary: source === 'adaptation'
        ? (adaptationProposal?.summary ?? '')
        : typeof llmResult?.summary === 'string' ? llmResult.summary : '',
      adaptation: source === 'adaptation' && adaptationProposal
        ? {
            decision: adaptationProposal.decision,
            warranted: adaptationProposal.warranted,
            headline: adaptationProposal.headline,
            confidence: adaptationProposal.confidence,
            no_change_reason: adaptationProposal.no_change_reason,
            evidence: adaptationProposal.evidence,
            trade_offs: adaptationProposal.trade_offs,
            limitations: adaptationProposal.limitations,
            alternatives_considered: adaptationProposal.alternatives_considered,
          }
        : null,
      evidence_limits: ['Approval is disabled until a server signing key and hosted write/readback verification are configured.', 'Recovery records may be missing or sparse.',
        'Modelled TSB is not a direct measure of fatigue.',
        'No schedule changes occur unless the athlete explicitly approves.'] });
  } catch (error) {
    return Response.json({ error: 'Request could not be completed' }, { status: 500 });
  }
}