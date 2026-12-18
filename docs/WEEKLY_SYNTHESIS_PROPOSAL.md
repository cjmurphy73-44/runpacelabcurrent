# Weekly training synthesis: proposed data contract and placement

Status: the contract and the card are implemented in this sprint. The dashboard
consolidation at the end of this document is not: no existing widget has been
removed or replaced, and none should be until the new synthesis is verified in use.

Implemented: `base44/shared/weeklySynthesis.ts` (deterministic block, evidence
gate, prompt), `base44/functions/weeklySynthesis/entry.ts`, the `WeeklySynthesis`
entity, `src/lib/weeklySynthesis.js` (week window and presentation) and
`src/components/dashboard/WeeklyIntelligenceCard.jsx`, placed directly under the
dashboard greeting.

## Live validation (2026-12-09, real athlete)

The first report was built against the owner's own linked athlete profile
(week 7-13 Dec, one stream-verified run, readiness on 3 of 7 days, an active
plan with no sessions scheduled this week). Three real defects were found and
fixed:

1. **A running week was compared with finished weeks.** A 3-day total was
   measured against a 7-day average, which read as a large shortfall. The block
   now carries per-day load and minutes plus a per-day baseline, the copy uses
   those while the week is open, and the evidence gate rejects whole-week
   baseline claims for a partial week.
2. **"No planned sessions" hid an active plan.** The athlete had an active
   plan with nothing scheduled, which read as "no plan". The handler now reads
   the active plan and the copy distinguishes the two cases.
3. **Form was read as zero on a day not yet recalculated.** Today's DailyMetrics
   row carried CTL/ATL/TSB 0 while yesterday held 41/-1. The block now takes the
   most recent day with a real fitness value.

Rebuild verified: the same athlete-week record is updated in place (one row,
same id) and a plain re-request returns the stored synthesis without a second
model call.

## Goal

Replace the competing weekly widgets (Weekly summary, AI synthesis, and the
weekly part of the coach briefing) with one narrative that connects the last
seven days and cites the evidence behind each claim. Same standard as the workout
report: observation versus inference, no diagnosis, honest about missing data.

## Data contract

All reads are athlete-scoped. The synthesis is computed server-side in one
backend function so the numbers are identical for every client.

Inputs, by window:

- **Last 7 days** of `WorkoutSession`: `id, date, sport, duration_minutes,
  duration_seconds, distance_km, avg_hr, avg_power, session_trimp, session_tss,
  load_source, load_coverage_pct, laps` (count only), `training_plan_session_id`.
- **Previous 28 days** of the same fields, used only as a baseline for volume and
  load, never as a performance claim.
- **Last 14 days** of `DailyMetrics`: `readiness_score, sleep_duration_hours,
  hrv, resting_hr, confirmed_rest, calculated_ctl, calculated_atl, calculated_tsb`.
- **`TrainingPlanSession`** rows for the window: prescribed duration, zone,
  status, `completed_workout_id`.
- **`WorkoutFeedback.verdict`** for sessions in the window, as one-line context.
- **`AiUsageEvent`** with `action: "weekly_synthesis"` and a week key
  (`athlete_id:ISO-year-week`) for duplicate-submit protection.

Deterministic block computed in code before any model call:

```
{
  week: { start, end, iso_week },
  sessions: [{ id, date, sport, minutes, load, load_source }],
  totals: { sessions, minutes, distance_km, load, verified_load_share_pct },
  baseline: { minutes_per_week_4w, load_per_week_4w },
  plan: { planned_sessions, completed, partial, skipped, excess },
  recovery: { rest_days, readiness_avg, readiness_trend, sleep_avg_hours, hrv_trend },
  evidence_gaps: ["no verified HR stream on 2 of 4 sessions", "..."]
}
```

Model output, stored on the synthesis record:

```
{
  headline: string,                     // one sentence, the week's verdict
  narrative: string,                    // 3-5 sentences, each citing a block field
  observations: [{ text, basis }],      // directly recorded values
  inferences: [{ text, basis, kind: "inference" }],
  watch: [{ text, basis }],             // uncertainty or missing evidence
  next_week: [{ action, basis, kind }]  // max 3, proportionate to current load state
}
```

Rules enforced in the prompt and validated after generation:

- Every `basis` must name a field from the deterministic block; a claim with no
  basis is dropped rather than stored.
- No diagnosis, no injury prediction, no medical advice, no promised outcome.
- Missing coverage is stated, never interpolated.
- Next-week volume changes must stay within the athlete's tier preference and
  current TSB; a ramp above the recent baseline is an inference and is labelled.
- Same week re-request returns the stored record (dedupe by week key).

## UI placement

One card, directly under `DashboardGreeting` and above the readiness card:
headline, then observations, then next week, with a collapsed evidence list.
`WeeklySummary` and `AISynthesisCard` are removed from `Home` in the same change
once the new card passes its tests. `CoachBriefing` keeps the plan-level view and
loses its weekly duplication. That removal is still pending: it needs one week of
live use on the real account first, and it is the only step left in this document.

Mobile: the same single card, headline first, evidence collapsed by default.

## Order of work

1. Deterministic weekly block + tests (no model).
2. Synthesis function with week-key dedupe + tests for prompt boundaries.
3. Card rendering with structured/legacy fallback.
4. Remove the replaced widgets from `Home` only after 1-3 are green.