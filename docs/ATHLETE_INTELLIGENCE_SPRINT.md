# Athlete intelligence and adaptive coaching sprint

Status: implemented and verified against the owner's linked athlete account on
2026-12-09. Editor checkpoint only; production runs the last published build until
the owner publishes.

## Delivered

1. **Multi-week adaptation engine** (`base44/shared/athleteAdaptation.ts`)
   Deterministic, twelve-week window, provenance-labelled. Classifies progressing,
   maintaining, detraining or uncertain from a decision table rather than a score.
   The current partial week never enters a trend.
2. **Adaptation record and function** (`AthleteAdaptation` entity,
   `base44/functions/athleteAdaptation/entry.ts`)
   Owner-scoped, Pro-gated, reused for six hours unless rebuilt. No model call, so
   no AI spend.
3. **Adaptive proposals** (`base44/shared/adaptiveProposal.ts`)
   At most one bounded change per assessment: reduce, progress, rebuild,
   `match_actual`, preserve or insufficient evidence. Each carries the original
   prescription, the replacement, the reason, the supporting measurements with
   provenance, the expected benefit, the trade-offs, the confidence and the
   limitations.
4. **Approval reuses the existing signed path**
   `requestMicroadjustment` gained `source: "adaptation"`. The deterministic
   proposal is validated by `validateAdjustments`, signed by `signPlanProposal`,
   and applied only through the existing approve path with per-session readback.
   Writes remain disabled in production, exactly as before.
5. **One connected narrative**
   `coachBriefing` now reads the stored weekly synthesis and the adaptation record
   as authoritative. The prompt forbids restating the week differently, and the
   grounding gate refuses to upgrade an uncertain direction into progress or to
   invent a decline.
6. **Athlete surfaces**
   `AdaptationOutlookCard` on the dashboard (direction, confidence, four signals
   with provenance, what is working, what is not, what would change it, what it
   cannot see) and `AdaptiveProposalReview` on the plan page (full evidence before
   any approval control).
7. **Private science**
   `base44/private-science/library/06-ADAPTATION-INTELLIGENCE.md` and a new
   `adaptation` domain in `METHOD_CATALOG.json`.

## Verification

- Full suite: 193 files, 1393 tests passing (up from 189/1346).
- Live positive path: adaptation built for the owner's athlete in 1.1 s; rebuild
  updated the same record in place (one row, same id); a foreign athlete returned
  404; `requestMicroadjustment` with `source: "adaptation"` returned the honest
  "no upcoming pending sessions" response with no model call.
- Real-account findings corrected: HRV-driven recovery lag now names HRV instead
  of readiness, "1 points" grammar fixed, and monotony now accepts confirmed rest
  days as legitimate zero-load days.

## Known limitations

- The owner's athlete has no stream-verified sessions in the comparison blocks, so
  measured performance is withheld and the state is honestly `uncertain`. That is
  the intended behaviour, not a defect.
- Monotony is still withheld for this athlete because no week has five days of
  recorded training or confirmed rest.
- The approval write path remains disabled in production pending the hosted
  write/readback acceptance that was already outstanding.
- Visual review on real devices was not possible from here; layout was verified
  through rendered component tests at both breakpoints' class sets.

## Next milestone

Individualised training response: estimate each athlete's own load-to-performance
relationship (the response coefficient and time constant) from their recorded
history, then use it to forecast which load progression is likely to produce a
measurable gain, with the uncertainty stated.