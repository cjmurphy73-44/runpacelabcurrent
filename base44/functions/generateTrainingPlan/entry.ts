// base44/functions/generateTrainingPlan/entry.ts
import { getAuthorizedAthlete, isRecordId } from '../../shared/ownership.ts';
// Server-side, plan-gated training-plan generation. The frontend FeatureGate only hides
// the button; without this server-side check a free-tier user could call the function
// directly via the SDK and burn a long Core InvokeLLM run + plan write.
//
// Two actions:
//   create  builds a new draft plan in one of three modes: race anchored, general (no race),
//           or a graded return to training after injury. A plan may be rolling, which means
//           its block has a fixed length but no final end date.
//   extend  appends the next block to an existing rolling plan, starting the day after the
//           block it already holds, and materializes the sessions for those weeks.
//
// The plan's shape is not left to the model. buildPeriodization() computes the block
// horizon, weekly volume targets, deloads, taper, intensity cap and per-session ceilings
// from the athlete's own load and recovery signals; the model only fills sessions inside
// that skeleton, and the result is validated against it before anything is persisted.

import { createClientFromRequest } from 'npm:@base44/sdk@0.8.38';
import { assertPaidPlan } from '../../shared/planGate.ts';
import { claimAiAllowance } from '../../shared/aiGuard.ts';
import { getTrainingPaces, getEquivalentTimes, formatPaceFromMs } from '../../shared/vdot.ts';
import { deriveRunningThresholdPace } from '../../shared/thresholdPace.ts';
import { PLAN_INTENSITY_ZONES, PLAN_SPORTS, validatePlanStructure, validatePlanAgainstPeriodization } from '../../shared/planValidation.ts';
import { buildPeriodization, formatPeriodizationTable } from '../../shared/periodization.ts';
import { assessAdaptation } from '../../shared/athleteState.ts';
import { computeHolisticReadiness, computeBaseline } from '../../shared/readiness.ts';
import { zoneFloorBpm } from '../../shared/hrZones.ts';
import { reportError } from '../../shared/errorReport.ts';
import { assessTrainingPlanEvidence } from '../../shared/trainingPlanEvidence.ts';
import { readTrainingPlanHistory } from '../../shared/trainingPlanHistory.ts';
import { prepareDraftPlanCommit } from '../../shared/planCommitPreparation.ts';

const DAY_MS = 86400000;
const PLAN_MODES = ['race_anchored', 'general', 'return_to_training'];

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    plan_title: { type: 'string' },
    athlete_summary: { type: 'string' },
    goal_architecture: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          metric: { type: 'string' },
          current_value: { type: 'string' },
          milestones: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, target: { type: 'string' } } } },
        },
      },
    },
    pace_zones: {
      type: 'array',
      items: { type: 'object', properties: { zone: { type: 'string' }, pace_range: { type: 'string' }, hr_range: { type: 'string' }, purpose: { type: 'string' } } },
    },
    prehab_routine: {
      type: 'array',
      items: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string' } } },
    },
    macrocycle: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          week_number: { type: 'integer' },
          start_date: { type: 'string' },
          end_date: { type: 'string' },
          phase: { type: 'string' },
          key_session: { type: 'string' },
          deload: { type: 'boolean' },
        },
      },
    },
    weekly_plans: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          week_number: { type: 'integer' },
          start_date: { type: 'string' },
          theme: { type: 'string' },
          totals: { type: 'string' },
          days: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                date: { type: 'string' },
                day_name: { type: 'string' },
                session_type: { type: 'string' },
                sport: { type: 'string', enum: PLAN_SPORTS },
                title: { type: 'string' },
                prescribed_duration_minutes: { type: 'number' },
                prescribed_intensity_zone: { type: 'string', enum: PLAN_INTENSITY_ZONES },
                description: { type: 'string' },
              },
            },
          },
        },
      },
    },
    nutrition_system: {
      type: 'array',
      items: { type: 'object', properties: { session_type: { type: 'string' }, before: { type: 'string' }, during: { type: 'string' }, after: { type: 'string' } } },
    },
    hrv_framework: {
      type: 'array',
      items: { type: 'object', properties: { condition: { type: 'string' }, action: { type: 'string' } } },
    },
    injury_audit_questions: { type: 'array', items: { type: 'string' } },
    injury_red_flags: { type: 'array', items: { type: 'string' } },
    phase2_note: { type: 'string' },
  },
  required: ['plan_title', 'athlete_summary', 'weekly_plans', 'macrocycle'],
};

/** Bucket logged minutes into the last `weeks` seven-day windows, oldest first. */
function weeklyMinutesHistory(sessions, todayIso, weeks = 6) {
  const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
  const buckets = new Array(weeks).fill(0);
  for (const s of sessions || []) {
    if (!s?.date) continue;
    const ms = new Date(`${s.date}T00:00:00Z`).getTime();
    if (!Number.isFinite(ms)) continue;
    const ago = Math.floor((todayMs - ms) / (7 * DAY_MS));
    if (ago < 0 || ago >= weeks) continue;
    buckets[weeks - 1 - ago] += s.duration_minutes || 0;
  }
  return buckets.map((v) => Math.round(v));
}

/** Latest holistic readiness, or one computed from the athlete's own recovery baseline. */
async function resolveReadiness(base44, athleteId, tsb) {
  let metrics = [];
  try {
    metrics = await base44.asServiceRole.entities.DailyMetrics.filter({ athlete_id: athleteId }, '-date', 21);
  } catch (_e) {
    return null;
  }
  if (!Array.isArray(metrics) || metrics.length === 0 ||
      metrics.some(m => !m || m.athlete_id !== athleteId)) return null;
  // Old or future readiness cannot be used as current planning evidence.
  const now = new Date().toISOString().slice(0, 10);
  const todayMs = Date.parse(now + 'T00:00:00Z');
  const eligible = metrics.filter(m => typeof m?.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(m.date) &&
    Number.isFinite(Date.parse(m.date + 'T00:00:00Z')) &&
    new Date(m.date + 'T00:00:00Z').toISOString().slice(0,10)===m.date &&
    todayMs-Date.parse(m.date + 'T00:00:00Z')>=0 &&
    todayMs-Date.parse(m.date + 'T00:00:00Z')<=86400000);
  if (!eligible.length) return null;
  const stored = eligible.find((m) => typeof m.readiness_score === 'number' &&
    Number.isFinite(m.readiness_score) && m.readiness_score >= 0 && m.readiness_score <= 100);
  if (stored) return { score: Math.round(stored.readiness_score), source: 'stored', date: stored.date };

  const latest = eligible[0];
  const older = metrics.filter(m => typeof m?.date==='string' && m.date < latest.date);
  const score = computeHolisticReadiness(
    {
      hrv: latest.hrv ?? null,
      sleep_score: latest.sleep_score ?? null,
      sleep_duration_hours: latest.sleep_duration_hours ?? null,
      resting_hr: latest.resting_hr ?? null,
      body_battery: latest.body_battery ?? null,
      stress_score: latest.stress_score ?? null,
      tsb,
    },
    {
      hrv: computeBaseline(older, 'hrv'),
      resting_hr: computeBaseline(older, 'resting_hr'),
      sleep_score: computeBaseline(older, 'sleep_score'),
      sleep_duration_hours: computeBaseline(older, 'sleep_duration_hours'),
    },
  );
  return score == null ? null : { score, source: 'computed', date: latest.date };
}

function addDays(iso, days) {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(ms) ? new Date(ms + days * DAY_MS).toISOString().slice(0, 10) : iso;
}

function isIsoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`));
}

/** The mode-specific rules handed to the model as binding constraints. */
function modeRules(mode, periodization) {
  if (mode === 'return_to_training') {
    const cap = periodization.intensity_cap;
    const ladder = (periodization.return_progression || [])
      .map((r) => `Week ${r.week_number}: ${r.label}`).join('\n');
    return `This is a GRADED RETURN TO TRAINING after injury. It is not a build block and it is not a race block.
- The walk/run ladder below is the running prescription. Use it verbatim for each week's running session.
${ladder}
- ${cap ? `Weeks 1 to ${cap.until_week} are capped to easy effort (max ${cap.max_zone}). No tempo, threshold, interval, race-pace or quality sessions in those weeks.` : 'Keep all sessions at easy effort.'}
- ${periodization.run_allowed
      ? 'Running is cleared, so the ladder includes running. Every running session description must state the walk/run structure and the rule that the athlete holds the same stage if symptoms increase.'
      : 'A return to running is NOT cleared. Prescribe no running sessions at all. Use walking, cycling, swimming, elliptical and strength, and say plainly that running is omitted because it has not been cleared.'}
- Every week, the plan must carry a symptom check: pain during and 24 hours after each session, and the rule that a week with increased symptoms repeats the same stage rather than advancing.
- Do not promise a timeline for return or imply the athlete is recovered.`;
  }
  if (mode === 'general') {
    return `This is a GENERAL TRAINING BLOCK with no race. There is no taper, no race week and no race-pace sharpening.
- Every week is either a build week or a deload week, exactly as the skeleton says.
- Progress aerobic volume and easy-effort durability, with one quality session per week at most.
- Do not invent a target race, a race date or race-specific paces.`;
  }
  return `This is a RACE-ANCHORED block built to the race calendar below.
- The race week must contain the race itself, on the exact race date, with session_type "race".
- Taper weeks reduce volume while retaining intensity.`;
}

Deno.serve(async (req) => {
  const base44 = createClientFromRequest(req);
  try {
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = (await req.json().catch(() => null)) ?? {};
    const action = body.action === 'extend' ? 'extend' : 'create';
    const { athlete_id, race_goals, long_term_goal, plan_mode, rolling, block_weeks, return_context, plan_id } = body;
    if (!isRecordId(athlete_id)) return Response.json({ error: 'athlete_id is required' }, { status: 400 });
    if (plan_mode !== undefined && !PLAN_MODES.includes(plan_mode)) {
      return Response.json({ error: 'Unsupported plan mode' }, { status: 400 });
    }
    if (rolling !== undefined && typeof rolling !== 'boolean') {
      return Response.json({ error: 'rolling must be true or false' }, { status: 400 });
    }
    if (block_weeks !== undefined && (!Number.isInteger(block_weeks) || block_weeks < 4 || block_weeks > 12)) {
      return Response.json({ error: 'block_weeks must be a whole number between 4 and 12' }, { status: 400 });
    }
    if (action === 'extend' && !isRecordId(plan_id)) {
      return Response.json({ error: 'plan_id is required' }, { status: 400 });
    }

    const athlete = await getAuthorizedAthlete(base44, user, athlete_id);
    if (!athlete) return Response.json({ error: 'Athlete profile not found' }, { status: 404 });

    const gate = await assertPaidPlan(base44, user);
    if (!gate.ok) return Response.json({ error: 'Plan generation requires a Pro plan.', plan: gate.plan }, { status: 402 });

    // Resolve what the block has to continue from before reading history or spending credits.
    let existingPlan = null;
    if (action === 'extend') {
      existingPlan = await base44.asServiceRole.entities.TrainingPlan.get(plan_id).catch(() => null);
      if (!existingPlan || existingPlan.athlete_id !== athlete.id) {
        return Response.json({ error: 'Plan not found' }, { status: 404 });
      }
      if (existingPlan.status !== 'active') {
        return Response.json({ error: 'Only an active plan can be extended' }, { status: 400 });
      }
      if (existingPlan.rolling !== true) {
        return Response.json({ error: 'This plan is not open-ended' }, { status: 400 });
      }
    }

    // Read the bounded recent history completely before reserving model spend.
    // Incomplete pages, identity collisions or foreign records fail closed.
    const todayIso = new Date().toISOString().slice(0, 10);
    let recentSessions;
    try {
      recentSessions = await readTrainingPlanHistory(
        base44.asServiceRole.entities.WorkoutSession, athlete.id, todayIso,
      );
    } catch {
      return Response.json({ error: 'Complete owned training history could not be verified. Plan not generated.' }, { status: 503 });
    }

    // Baseline-test enrichment is optional, the PhysiologicalBaselines entity may not be
    // configured for this app, so a missing schema shouldn't fail the whole plan generation.
    let latestBaseline = null;
    try {
      const baselines = await base44.asServiceRole.entities.PhysiologicalBaselines.filter({ athlete_id }, '-recorded_date', 1);
      latestBaseline = Array.isArray(baselines) && baselines[0]?.athlete_id === athlete.id
        ? baselines[0] : null;
    } catch (_e) {
      latestBaseline = null;
    }

    const totalSessions = recentSessions.length;
    const totalKm = recentSessions.reduce((sum, s) => sum + (s.distance_km || 0), 0);
    const oldestDate = totalSessions > 0 ? recentSessions[recentSessions.length - 1].date : null;
    const weeksOfData = oldestDate ? Math.max(1, Math.round((Date.now() - new Date(oldestDate).getTime()) / (7 * 86400000))) : 0;

    // Derive VDOT training paces, equivalent race times, and the reconciled running
    // threshold pace server-side from the authoritative shared science modules so the
    // LLM receives validated numbers rather than guessing.
    let trainingPaces = null, equivalentTimes = null, thresholdPace = null;
    try {
      const vdot = athlete.vdot_estimate;
      if (vdot && vdot > 0) {
        trainingPaces = getTrainingPaces(vdot);
        equivalentTimes = getEquivalentTimes(vdot);
      }
      thresholdPace = deriveRunningThresholdPace(recentSessions, vdot, athlete.functional_threshold_pace_ms, athlete.lactate_threshold_hr);
    } catch (_e) { /* best-effort enrichment */ }

    const planEvidence = assessTrainingPlanEvidence(recentSessions, todayIso);
    if (planEvidence.state !== 'observational_only') {
      return Response.json({ error: 'Workout evidence could not be verified. Plan not generated.' }, { status: 503 });
    }

    // Deterministic load + recovery assessment, computed here rather than asked of the model.
    const adaptation = assessAdaptation(recentSessions);
    const tsb = typeof athlete.current_tsb === 'number' ? athlete.current_tsb : adaptation.load_state.tsb;
    const ctl = typeof athlete.current_ctl === 'number' ? athlete.current_ctl : adaptation.load_state.ctl;
    const readiness = await resolveReadiness(base44, athlete_id, tsb);

    const tierKey = athlete.training_tier_preference === 'moderate' ? 'intermediate' : (athlete.training_tier_preference || 'conservative');
    // An empty, sparse or inconsistent source cannot establish an athlete's
    // prior training capacity, whatever tier they selected in settings.
    const verifiedBaseline = planEvidence.baseline === 'observed_history';
    const effectiveTier = verifiedBaseline ? tierKey : 'conservative';

    // An extension continues a rolling plan. A completed return block continues as regular
    // training rather than reopening the graded return at a fraction of current volume.
    const mode = action === 'extend'
      ? (existingPlan.plan_mode === 'return_to_training' ? 'general' : (existingPlan.plan_mode || 'general'))
      : (plan_mode || (Array.isArray(race_goals) && race_goals.some((g) => g && g.date) ? 'race_anchored' : 'general'));
    const isRolling = action === 'extend' ? true : rolling === true;

    const sanitizedReturn = mode === 'return_to_training' && return_context && typeof return_context === 'object'
      ? {
        area: typeof return_context.area === 'string' ? return_context.area.slice(0, 200) : '',
        last_symptom_date: isIsoDate(return_context.last_symptom_date) ? return_context.last_symptom_date : '',
        cleared_to_run: return_context.cleared_to_run === true,
      }
      : null;

    const goals = mode === 'race_anchored' && Array.isArray(race_goals)
      ? race_goals.filter((g) => g && g.date)
      : [];
    const sortedGoals = [...goals].sort((a, b) => a.date.localeCompare(b.date));

    // A continuation block starts the day after the block already on the calendar.
    const blockStart = action === 'extend'
      ? (() => {
        const next = existingPlan.end_date ? addDays(existingPlan.end_date, 1) : todayIso;
        return next > todayIso ? next : todayIso;
      })()
      : todayIso;

    const periodization = buildPeriodization({
      today: blockStart,
      raceGoals: sortedGoals,
      tier: effectiveTier,
      mode,
      blockWeeks: action === 'extend' ? (existingPlan.block_weeks ?? null) : block_weeks ?? null,
      returnContext: sanitizedReturn,
      currentCtl: verifiedBaseline ? ctl : null,
      currentTsb: verifiedBaseline ? tsb : null,
      weeklyMinutesHistory: planEvidence.baseline_weekly_minutes || [90,90,90,90],
      readinessScore: verifiedBaseline ? readiness?.score ?? null : null,
      acwr: verifiedBaseline ? adaptation.load_state.acwr : null,
    });

    const weekDates = periodization.weeks.map((w) => ({
      week_number: w.week_number,
      start_date: w.start_date,
      end_date: w.end_date,
      days: w.days,
    }));
    const horizonWeeks = periodization.horizon_weeks;
    const today = new Date(todayIso + 'T00:00:00Z');
    const lastGoalDate = sortedGoals.length > 0 ? new Date(sortedGoals[sortedGoals.length - 1].date) : null;
    const totalGoalWeeks = lastGoalDate
      ? Math.floor(Math.max(0, lastGoalDate.getTime() - today.getTime()) / DAY_MS / 7) + 1
      : 0;
    const needsPhase2Note = mode === 'race_anchored' && totalGoalWeeks > horizonWeeks;

    let zoneFloors = [];
    try {
      zoneFloors = zoneFloorBpm(athlete.resting_hr, athlete.max_heart_rate);
    } catch (_e) { zoneFloors = []; }

    const loadState = adaptation.load_state;
    const guard = periodization.guardrails;
    // Do not reserve a costly AI slot until the owner, historical rows,
    // deterministic evidence and periodization skeleton are verified.
    const allowance = await claimAiAllowance(base44, {
      action: 'generate_training_plan', athleteId: athlete.id, userId: user.id,
    });
    if (!allowance.ok || allowance.duplicate) {
      return Response.json({ error: 'Plan generation allowance unavailable. Try again later.' }, { status: 429 });
    }

    const continuation = action === 'extend'
      ? `CONTINUATION BLOCK ${(existingPlan.block_index ?? 1) + 1} of an open-ended plan. The athlete has already completed the weeks before ${periodization.weeks[0].start_date}. Continue the progression from where they are: do not restart at an introductory volume, and do not repeat the opening weeks of the previous block.`
      : '';

    const prompt = `You are TrainPaceLab's evidence-aware planning interpreter, filling the already computed and validated periodization skeleton. You have at most 90 days of owner-scoped saved workout history, not necessarily the complete athlete history. Use individual numerical HR or pace only where the supplied server-derived reference supports them; otherwise explicitly label missing benchmarks and use qualitative effort descriptions. Never fabricate precise measurements to fill a gap.
${continuation ? `\n${continuation}\n` : ''}
ATHLETE PROFILE:
- Name: ${athlete.first_name} ${athlete.last_name}
- Age/Sex: ${athlete.age || 'unknown'} / ${athlete.sex || 'unknown'}
- Max HR: ${athlete.max_heart_rate || 'unknown'} bpm
- Resting HR: ${athlete.resting_hr || 'unknown'} bpm
- Lactate Threshold HR: ${athlete.lactate_threshold_hr || 'unknown'} bpm
${zoneFloors.length === 6 ? `- Karvonen zone floors (server-derived, use these exact bpm in pace_zones): Z1 ${zoneFloors[0]}+, Z2 ${zoneFloors[1]}+, Z3 ${zoneFloors[2]}+, Z4 ${zoneFloors[3]}+, Z5 ${zoneFloors[4]}+, max ${zoneFloors[5]}` : ''}
- VDOT estimate: ${athlete.vdot_estimate || 'unknown'}
- FTP: ${athlete.ftp_watts || 'unknown'} watts
- Training tier used for draft: ${effectiveTier} (${verifiedBaseline ? 'recorded history supports a baseline' : 'conservative default due to incomplete recorded history'})
- Injury history: ${athlete.injury_history || 'none reported'}
${sanitizedReturn ? `- Return-to-training context: area "${sanitizedReturn.area || 'not stated'}", last symptom ${sanitizedReturn.last_symptom_date || 'not stated'}, cleared to run: ${sanitizedReturn.cleared_to_run ? 'yes' : 'no or unknown'}` : ''}
${latestBaseline ? `- Latest baseline test (${latestBaseline.recorded_date}): VO2Max ${latestBaseline.vo2max_ml_kg_min || 'n/a'} ml/kg/min, FTP ${latestBaseline.functional_threshold_power_watts || 'n/a'}W, LTHR ${latestBaseline.lactate_threshold_hr_bpm || 'n/a'} bpm` : '- No baseline test on file'}
- Training history on file: ${totalSessions} sessions / ${totalKm.toFixed(0)}km / ~${weeksOfData} weeks of data
${trainingPaces ? `- Daniels training paces (server-derived), Easy: ${trainingPaces.easy.formatted}, Marathon: ${trainingPaces.marathon.formatted}, Threshold: ${trainingPaces.threshold.formatted}, Interval: ${trainingPaces.interval.formatted}, Repetition: ${trainingPaces.repetition.formatted}` : '- Daniels training paces: unknown (set a VDOT estimate on the profile)'}
${equivalentTimes ? `- Equivalent race times (server-derived), 5K: ${equivalentTimes.fiveKm.formatted}, 10K: ${equivalentTimes.tenKm.formatted}, Half: ${equivalentTimes.halfMarathon.formatted}, Marathon: ${equivalentTimes.marathon.formatted}` : ''}
${thresholdPace && thresholdPace.paceMs ? `- Derived running threshold pace: ${formatPaceFromMs(thresholdPace.paceMs)}/km (${thresholdPace.source}; ${thresholdPace.observedRunCount} qualifying runs in last 42 days)` : '- Derived running threshold pace: unknown, set a VDOT or log threshold-intensity runs'}

CURRENT LOAD AND RECOVERY STATE (server-computed, treat as fact):
- CTL (modelled chronic training load, not measured fitness): ${verifiedBaseline ? ctl : 'unavailable for plan progression'}
- ATL (modelled acute load): ${verifiedBaseline ? loadState.atl : 'unavailable for plan progression'}
- TSB (modelled training balance): ${verifiedBaseline ? tsb : 'unavailable for plan progression'}
- Acute:chronic workload ratio: ${verifiedBaseline ? loadState.acwr ?? 'not enough history' : 'not verified'}
- Modelled CTL ramp over the last 7 days: ${verifiedBaseline ? loadState.ctl_ramp_7d ?? 'not enough history' : 'not verified'}
- Holistic readiness observation: ${verifiedBaseline && readiness ? `${readiness.score}/100 (${readiness.date})` : 'not established for this plan'} (not medical or training clearance)
- Adaptation flags: ${adaptation.flags.length > 0 ? adaptation.flags.join(', ') : 'none'}

RECORDING-BOUND PLAN EVIDENCE (server computed, advisory and non-prescriptive):
${JSON.stringify(planEvidence)}
Only mention specific sport comparisons when their state indicates evidence; do not invent causal fitness improvements. If history quality is insufficient, explain conservative default volume and do not claim the athlete has demonstrated that capacity.

PLAN MODE: ${mode}
${modeRules(mode, periodization)}

RACE GOALS (chronological): ${sortedGoals.length > 0 ? JSON.stringify(sortedGoals) : (mode === 'race_anchored' ? 'None specified' : 'None. This block is not anchored to a race.')}
LONG-TERM GOAL: ${long_term_goal || 'Not specified'}

PERIODIZATION SKELETON (server-computed from the athlete's own load history, capped ramp and race calendar). This is binding:
${formatPeriodizationTable(periodization)}

WHY THESE NUMBERS:
${periodization.notes.map((n) => `- ${n}`).join('\n')}

HARD CONSTRAINTS (the plan is rejected and regenerated if any of these fail):
1. Generate exactly ${horizonWeeks} weeks, using these EXACT calendar dates. One macrocycle row and one weekly_plans entry per week; every day's "date" must be one of the 7 days listed for its week:
${JSON.stringify(weekDates)}
2. Each week's total of prescribed_duration_minutes across its non-rest days must land within 10% of that week's target minutes shown above.
3. No single session may exceed ${guard.max_session_minutes} minutes, and no long run may exceed ${guard.max_long_session_minutes} minutes.
4. A week marked "deload" or "post_race" must be lighter than the week before it. A week marked "taper" must be lighter than the taper week before it, and intensity must be retained while only volume falls.
${mode === 'race_anchored' ? '5. The race week must contain the race itself, on the exact race date, with session_type "race".' : `5. There is no race week in this block. Do not schedule any session with session_type "race".`}
6. Respect the phase: base weeks are aerobic volume, build weeks develop threshold, peak weeks sharpen with race-pace work. Do not stack high-intensity days back to back.
${periodization.intensity_cap ? `7. Weeks 1 to ${periodization.intensity_cap.until_week} must contain no session above easy effort. Any tempo, threshold, interval, quality or race-pace session in those weeks fails validation.` : ''}

STRUCTURE REQUIRED (keep prose tight, this is a working plan, not an essay):
1. plan_title, descriptive, mentions the goal and block length.
2. athlete_summary, 3-4 sentences synthesizing VDOT/HR zones/CTL-ATL-TSB/readiness/injury context into a physiological narrative, and stating what the periodization is doing and why.
3. goal_architecture, ${mode === 'race_anchored' ? 'for each key race distance/metric, current value + a milestone per race goal' : 'for this block, the progression targets the athlete is working to (weekly duration, easy-effort durability, any strength goal), each with a current value and a milestone'}.
4. pace_zones, Z1 Recovery through Z5 VO2max (+ rep pace if relevant). Use ONLY supplied valid athlete-specific benchmark ranges. If the required pace or HR benchmarks are absent, mark that range as unavailable rather than inventing numbers.
5. prehab_routine, a daily 8-10 minute injury-prevention routine targeting the athlete's injury_history (if none, a sensible general running prehab routine). Brief "why" for each exercise.
6. macrocycle, one row per week: phase (copy the phase name from the skeleton), key session, deload flag (copy from the skeleton), and the exact start/end dates.
7. weekly_plans, one entry per week: theme, totals in verified minutes (do not invent sport distance or TSS), and all 7 days filled using the exact dates given. Each day: session_type (rest/easy/recovery/quality/long/race), sport (lowercase), title, prescribed_duration_minutes, prescribed_intensity_zone (e.g. "Z2", "Z4", "rest", or "" for strength), and a concise description with validated HR/pace ranges where available; otherwise use effort descriptors and flag missing benchmarks. Keep each description to two sentences or fewer.
8. nutrition_system, fueling by session type (before/during/after) with CHO/protein grams where relevant.
9. hrv_framework, table mapping HRV/resting-HR deviations to specific training adjustments.
10. injury_audit_questions, short weekly self-check checklist tailored to this athlete's injury history.
11. injury_red_flags, symptoms meaning stop immediately and seek assessment.
${needsPhase2Note
      ? `12. phase2_note, since the true goal horizon (${totalGoalWeeks} weeks) extends beyond this ${horizonWeeks}-week block, a short narrative on what comes next and that it will be recalibrated after this block's race result.`
      : isRolling
        ? `12. phase2_note, one or two sentences on what the next block will do when this ${horizonWeeks}-week block ends, since this plan is open-ended.`
        : '12. phase2_note, empty string, this plan already covers the full goal horizon.'}`;

    const generatePlan = (promptText) => base44.asServiceRole.integrations.Core.InvokeLLM({
      prompt: promptText,
      response_json_schema: PLAN_SCHEMA,
    });

    // The model is advisory; the server is authoritative. A structurally invalid plan is
    // regenerated once with the validator's exact complaints, then rejected rather than stored.
    let plan = await generatePlan(prompt);
    let validation = validatePlanStructure(plan, weekDates);
    let periodizationCheck = validation.valid
      ? validatePlanAgainstPeriodization(validation.sanitized, periodization)
      : { valid: false, errors: [], weekly: [] };

    if (!validation.valid || !periodizationCheck.valid) {
      const problems = [...validation.errors, ...periodizationCheck.errors].slice(0, 20);
      const weekly = periodizationCheck.weekly
        .map((w) => `Week ${w.week_number} (${w.kind}): target ${w.target} min, you prescribed ${w.actual} min`)
        .join('\n');
      plan = await generatePlan(`${prompt}

YOUR PREVIOUS ATTEMPT FAILED THE PLAN VALIDATOR WITH THESE ERRORS:
${problems.map((p) => `- ${p}`).join('\n')}

WEEKLY VOLUME CHECK (target vs what you prescribed):
${weekly}

Return the complete corrected plan. Fix every listed error, keep every hard constraint above, and keep the same ${horizonWeeks} weeks and exact dates.`);

      validation = validatePlanStructure(plan, weekDates);
      if (!validation.valid) {
        return Response.json({
          error: 'Plan generation produced an invalid structure. Please try again.',
          validation_errors: validation.errors,
        }, { status: 422 });
      }
      periodizationCheck = validatePlanAgainstPeriodization(validation.sanitized, periodization);
      if (!periodizationCheck.valid) {
        return Response.json({
          error: 'Plan generation did not match the periodization targets. Please try again.',
          validation_errors: periodizationCheck.errors,
        }, { status: 422 });
      }
    }
    const safePlan = validation.sanitized;

    // Re-confirm ownership before writing anything.
    if (!(await getAuthorizedAthlete(base44, user, athlete_id))) {
      return Response.json({ error: 'Athlete profile not found' }, { status: 404 });
    }

    if (action === 'extend') {
      const existingWeeks = Array.isArray(existingPlan.weekly_plans) ? existingPlan.weekly_plans : [];
      const existingMacro = Array.isArray(existingPlan.macrocycle) ? existingPlan.macrocycle : [];
      const offset = existingWeeks.length;
      const newWeeks = safePlan.weekly_plans.map((w, i) => ({ ...w, week_number: offset + i + 1 }));
      const newMacro = (Array.isArray(safePlan.macrocycle) ? safePlan.macrocycle : [])
        .map((w, i) => ({ ...w, week_number: offset + i + 1 }));
      const ladder = periodization.return_progression || [];
      const continuedLadder = newWeeks.map((w, i) => {
        const src = ladder[Math.min(offset + i, ladder.length - 1)];
        return src ? { ...src, week_number: offset + i + 1 } : null;
      }).filter(Boolean);

      const prepared = prepareDraftPlanCommit({
        id: existingPlan.id,
        athlete_id,
        plan_title: safePlan.plan_title,
        weekly_plans: newWeeks,
      });
      if (!prepared.valid) {
        return Response.json({ error: 'The next block could not be prepared.', validation_errors: prepared.errors }, { status: 422 });
      }

      // Only the new weeks are materialized, and only once: a retry must not duplicate rows.
      const sessions = base44.asServiceRole.entities.TrainingPlanSession;
      const newStart = newWeeks[0]?.start_date || blockStart;
      const already = await sessions.filter(
        { training_plan_id: existingPlan.id, date: { $gte: newStart } }, 'date', 500,
      ).catch(() => []);
      const existingKeys = new Set((Array.isArray(already) ? already : []).map(
        (row) => `${row.date}|${row.prescribed_duration_minutes}|${row.prescribed_intensity_zone || ''}`,
      ));
      const toCreate = prepared.sessions.filter(
        (row) => !existingKeys.has(`${row.date}|${row.prescribed_duration_minutes}|${row.prescribed_intensity_zone || ''}`),
      );
      if (toCreate.length) {
        await sessions.bulkCreate(toCreate.map((row) => ({ ...row, created_by_id: athlete.created_by_id })));
      }

      const updated = await base44.asServiceRole.entities.TrainingPlan.update(existingPlan.id, {
        weekly_plans: [...existingWeeks, ...newWeeks],
        macrocycle: [...existingMacro, ...newMacro],
        end_date: newWeeks[newWeeks.length - 1]?.end_date || existingPlan.end_date,
        block_index: (existingPlan.block_index ?? 1) + 1,
        block_weeks: periodization.block_weeks,
        plan_mode: mode,
        return_progression: mode === 'return_to_training'
          ? [...(existingPlan.return_progression || []), ...continuedLadder]
          : existingPlan.return_progression,
        phase2_note: safePlan.phase2_note || existingPlan.phase2_note || '',
      });

      return Response.json({
        success: true,
        training_plan: updated,
        extended: { block_index: updated.block_index, weeks_added: newWeeks.length, sessions_added: toCreate.length },
      });
    }

    // Persist as a draft so the athlete can review on /plan, then commit (commitTrainingPlan
    // materializes TrainingPlanSession rows and flips the status to active).
    const startDate = weekDates[0]?.start_date || todayIso;
    const endDate = weekDates[weekDates.length - 1]?.end_date || todayIso;
    const trainingPlan = await base44.asServiceRole.entities.TrainingPlan.create({
      athlete_id,
      created_by_id: athlete.created_by_id,
      status: 'draft',
      plan_mode: mode,
      rolling: isRolling,
      block_weeks: periodization.block_weeks,
      block_index: 1,
      return_context: sanitizedReturn || undefined,
      return_progression: periodization.return_progression,
      start_date: startDate,
      end_date: endDate,
      tier: effectiveTier,
      race_goals: sortedGoals,
      plan_title: safePlan.plan_title,
      athlete_summary: safePlan.athlete_summary,
      goal_architecture: safePlan.goal_architecture,
      pace_zones: safePlan.pace_zones,
      prehab_routine: safePlan.prehab_routine,
      macrocycle: safePlan.macrocycle,
      weekly_plans: safePlan.weekly_plans,
      nutrition_system: safePlan.nutrition_system,
      hrv_framework: safePlan.hrv_framework,
      injury_audit_questions: safePlan.injury_audit_questions,
      injury_red_flags: safePlan.injury_red_flags,
      phase2_note: safePlan.phase2_note || '',
    });

    return Response.json({ success: true, training_plan: trainingPlan,
      evidence_summary: planEvidence,
      periodization: {
      horizon_weeks: periodization.horizon_weeks,
      mode: periodization.mode,
      block_weeks: periodization.block_weeks,
      distance_class: periodization.distance_class,
      notes: periodization.notes,
      guardrails: periodization.guardrails,
      intensity_cap: periodization.intensity_cap,
      run_allowed: periodization.run_allowed,
    } });
  } catch (error) {
    try { await reportError(base44, { source: 'generateTrainingPlan', message: error.message, stack: error.stack, severity: 'High' }); } catch {}
    return Response.json({ error: 'Could not generate training plan' }, { status: 500 });
  }
});