# TrainPaceLab — Master Development Roadmap

**Version:** 1.0 (2026-12-04)
**Strategy:** Athlete Intelligence 2.0
**Authority:** Owner-approved product direction. This roadmap guides prioritization; it does not override explicit owner instructions, security policies or specific release gates.

## 1. North star

Understand your training. Own your progress.

Build the most useful evidence-aware endurance training workspace for individual athletes and coaches. Connect running, cycling, swimming and multisport training, physiology, recovery, goals and athlete feedback into a coherent understanding that improves with sufficient evidence.

Success is not the number of features, charts, scores or AI responses. Success is an athlete understanding what happened, what it means, what is uncertain, and what to do next within their current goals and restrictions.

## 2. Architectural direction

Strengthen the existing shared athlete understanding and evidence contracts; do not create another competing state engine.

```text
Provider data / files / manual entry / athlete feedback / consented health
                              |
      Authenticated ingestion, source identity, durable recordings
                              |
      Validated observations, coverage, units and provenance
                              |
      Deterministic science + individual longitudinal evidence
                              |
      Authoritative athlete intelligence / current plan / restrictions
                              |
      Home | Workout Review | Analytics | Recovery | Coach | Plan
                              |
      Athlete-controlled decisions and explicit review
```

Keep recorded measurements, derived observations, modelled estimates, athlete reports and AI interpretations distinguishable. Missing data in one channel must not invalidate independent valid observations. No data is not zero, rest, good recovery, or failed training. A verified original archive and verified channel coverage are different properties. Never invent timing, distance, physiological measurements or source provenance.

Use the existing React/Vite and Base44 architecture, existing scientific modules, owner-scoped entity contracts, recording archive and query invalidation mechanisms. Consult ARCHITECTURE_CONSOLIDATION.md, MATH_MODULE_INVENTORY.md, PHYSIOLOGY_ODE_VS_EWMA.md and WORKOUT_BACKEND_RELEASE.md where relevant. Verify current implementation before applying older documentation.

## 3. Prioritized development portfolio

P0 means foundational and currently highest priority, not permission to bypass gates. P1 extends the connected experience. P2 improves polish and commercial readiness. Independent safe work may proceed concurrently.

### P0-A — Reliable data and integration

- Complete provider-to-workout-to-original-recording-to-analysis lifecycle for Garmin, COROS, Strava and supported file formats.
- Preserve source identity, timestamps, units, channel completeness, durable archive readback, retry recovery and deduplication.
- Verify long recordings, missing/corrupted chunks, uncertain writes, concurrent delivery and account isolation. Do not claim transactionality from non-atomic entity writes.
- Make sync completeness, permissions, stale results and partial availability visible.
- Reconcile GitHub/Base44 authority non-destructively; establish a single integration workflow and rollback evidence.
- Exit: reproducible tests and authorized real-device acceptance for supported integrations; explicitly track unavailable provider capabilities and concurrency limitations.

### P0-B — Athlete Intelligence 2.0

- Consolidate existing athlete-state and athleteUnderstanding contracts rather than duplicate them.
- Connect longitudinal history, actual workload, sport-specific performance, individual baselines, recovery observations, stated goals, interruptions, current restrictions and explicitly shared effort.
- Distinguish intentional rest, documented interruption, missing recording and unexplained change without guessing.
- Strengthen evidence eligibility, temporal alignment, source completeness, confidence limitations, and independently available analysis channels.
- Validate individualized parameters, numerical methods, units, and model stability before enabling new writes.
- Exit: a shared versioned evidence boundary used consistently by Home, Workout Review, Analytics, Recovery, Coach and Plan; synthetic longitudinal and negative authorization tests; real authorized athlete acceptance.

### P0-C — Session execution and useful training plans

- Connect the saved prescription to a uniquely verified completed workout using existing reconciliation mechanisms.
- Explain recorded versus planned duration and valid intensity targets; compare intervals only when alignment and sensor coverage support it.
- Present session purpose, saved steps, weekly focus, planned rest versus unscheduled days, and appropriate sport-specific targets.
- Link private athlete reflection to explicit on-demand review; do not automatically expose notes or infer an effort score.
- Respect coach restrictions and distinguish adherence from performance improvement or medical clearance.
- Exit: Today -> session instructions -> workout -> execution review -> optional feedback -> plan review works consistently; no silent changes.

### P1-D — Longitudinal performance and mathematical depth

- Improve scalable, authenticated historical analysis beyond bounded browser telemetry reads.
- Support appropriate running, cycling and swimming performance comparisons, seasonal records, sustained efforts, and original-recording provenance.
- Audit existing Karvonen/HR zones, TRIMP, EWMA CTL/ATL/TSB, Banister, normalized cycling power, pace/grade adjustment, decoupling, CSS and recovery methods. Document assumptions, units, references, eligibility and limitations; execute numerical regression cases.
- Distinguish modelled load from measured fitness; never interchange TRIMP and TSS or claim unsupported physiological adaptation.
- Exit: accurate sport-specific trends with bounded history/read coverage, correction/deletion invalidation and understandable uncertainty.

### P1-E — Connected coaching and athlete-controlled planning

- Reuse existing athlete-state, post-workout review, coach briefing and plan-preview contracts.
- Explain advice using verified relevant context, not generic narratives; preserve restrictions, goals and data limitations.
- Separate deterministic calculations from AI interpretation.
- Keep automatic plan modification disabled; explicit athlete review, exact revision/ownership, signing, stale/replay protection, concurrency and verified write/readback are required for any enabled approval mechanism.
- Exit: useful evidence-based coaching and preview flow; production adjustment writes remain disabled until specific hosted safety and persistence gates are proven.

### P1-F — Recovery and women's health

- Support optional subjective recovery, sleep, HRV, resting HR and consented menstrual/symptom observations, with individual longitudinal baselines where supported.
- Explain freshness, measurement source, gaps and uncertainty. No medical clearance, deterministic phase-based prescriptions or inferred menstrual status.
- Purpose-specific consent, least privilege, export, deletion, retention and coach/AI isolation are mandatory. Private notes/journals are not automatically shared.
- Keep incomplete health capabilities disabled until their privacy lifecycle is verified.
- Exit: useful private recovery experience with real consent/export/deletion and isolation acceptance.

### P2-G — Complete everyday product and commercial readiness

- Mobile-first Today workspace, clear session history, search/date filters, logging, calendar, recovery, settings, exports, useful error/empty states and light/dark accessibility.
- Reduce overlapping charts, duplicate scores, unnecessary prompts, expensive queries and bundle costs. Keep deeper evidence accessible.
- Verify subscriptions, entitlement gates, checkout/webhooks, onboarding and owner operational visibility.
- Exit: complete signed-in journeys, accessible responsive layout, performance measurements, billing/security acceptance and clear operating documentation.

## 4. Agent ownership

| Workstream | Primary owner | Collaboration |
|---|---|---|
| Recording durability, provider ingestion, concurrency, reconciliation | Codex/backend agent | UI agent consumes verified contracts |
| Mathematics, longitudinal engine, shared athlete evidence | Codex/backend agent | UI agent specifies evidence needs and explains results |
| Session execution, Home/Plan/Calendar/Workout/Analytics UX | Base44/product agent | Backend agent provides existing authoritative interfaces |
| Recovery, women's health, coaching | Joint; split by backend vs presentation | Explicit privacy and consent review |
| GitHub/Base44 reconciliation, CI, release and rollback | Designated DevOps agent | Both builders coordinate changes |
| Owner monitor | Read-only auditor | Reports actionable risks, usage and deployment evidence; does not write or deploy |

Agent names are roles, not a guarantee of access or automatic assignment. Before each milestone inspect current HEAD, dirty state, existing work, open changes and concurrent ownership. Assign one owner for shared files/contracts. Do not duplicate mature features. If work overlaps, coordinate or preserve a separate integration branch; do not overwrite or force-push. A roadmap does not launch another agent.

## 5. Milestone sequence

1. Foundation: reconcile source authority, reliable recording/retry/reconstruction and identity, establish authorized acceptance.
2. Shared evidence: longitudinal athlete-state completeness, source quality, individual baselines, consistent downstream contracts.
3. Daily execution: complete Today, weekly plan, saved instructions, workout reconciliation and execution review.
4. Deeper performance: scalable personal records, sport trends and validated mathematical comparisons.
5. Connected decisions: feedback, coaching preview, plan review, recovery and consented health.
6. Whole-product acceptance: security, privacy lifecycle, performance, commercial flows, accessibility and device verification.

This sequence is dependency-aware, not a rigid waterfall. Continue independent work when a specific gate is blocked. Each milestone should deliver a connected capability, not an endless series of minor fixes.

## 6. Release and security policy

Controlled incremental releases are preferred over blanket RELEASE HOLD. Retain explicit security, privacy, billing, data integrity, provider acceptance and plan-write gates. A feature blocked on live acceptance is not production verified. Do not bundle unaccepted capabilities into a release just because unrelated changes pass tests.

- Use authorized test accounts/synthetic fixtures. No access to unrelated athlete records.
- Exact athlete/coach/admin ownership and RLS, least privilege service role, private files, signed URLs, webhook authenticity, idempotency, cache isolation and sanitized errors/logs.
- No private health or reflection text in general AI prompts. Explicit purpose-specific consent for any supported use.
- No destructive history operations, credential changes, unauthorized historical repairs, public source disclosure or expenditure.
- Protect user-owned intellectual property. Preserve existing local and concurrent changes.
- Verify source revision, integration status, full regression, typecheck, lint, build, rollback checkpoint and actual deployment status before reporting release.
- Where applicable execute Chromium/WebKit acceptance at 375, 390, 768 and 1280 px; mocked component tests are not live visual/provider acceptance.
- Keep automatic plan changes and unvalidated physiological writes disabled. Respect explicit owner restrictions.

## 7. Definition of done and reporting

For every substantial milestone report:

- What athlete problem is solved, roadmap workstream and acceptance criteria.
- Existing implementation reused and exact changed files/revisions.
- Executed targeted and full tests, numerical references where relevant, security negatives, browser/hosted acceptance and performance evidence.
- Explicit implementation / automated test / hosted acceptance / production status.
- Known limitations, failed tests, external blockers and next substantive task.
- Integration and rollback status; no fabricated metrics, test results or release claims.

Mark each item retained, corrected, connected, extended or retired before replacing functionality. Keep scientific documentation and evidence contracts aligned with implementation.

The next sprint should be chosen by the biggest unresolved athlete outcome and foundational dependency, not by the easiest file to edit. Do not repeatedly plan instead of implementing.

## 8. Current focus and status discipline

At adoption, prioritize P0-A/B/C in parallel: recording reliability and source reconciliation; coherent individual athlete evidence; useful prescribed-versus-completed review. Continue P1 performance science when independent. Verify the live repository and deployment state at the beginning of each sprint; historical chat reports and checkpoints are not current proof.

Known outstanding acceptance topics from prior development reports: GitHub/Base44 reconciliation, genuine signed-in provider workflows (especially multi-hour COROS), archive concurrency, health/reflection export and deletion lifecycle, plan approval persistence gates, mobile acceptance and bundle performance. Revalidate before declaring these resolved.

Maintain this roadmap as the primary strategy. Use existing technical inventories/backlogs for implementation detail. Update priorities and milestone acceptance evidence when scope or facts change, preserving owner-approved direction and explicit safety gates. Do not silently substitute a different product strategy.

## 9. Milestone evidence

### P0-B — Independently dated recovery observations (2026-12-04)

Retained the existing owner-scoped version 5 athlete-understanding contract and its descriptive recovery model. Home and AI Deep Dive now share the same projected workout and recovery reads with the same UTC cutoff. Plan micro-adjustment preview uses those same bounded readers. Coaching uses the shared computed report directly.

Each recovery metric selects its newest valid measurement from today or yesterday, independently of the other sensors. An exact repeat contributes one day. Conflicting readings on the newest day withhold that metric. Conflicting baseline days are excluded per metric. Up to 28 earlier unique valid days form a personal baseline, with at least seven required for comparison. Existing median / MAD calculations and the practical thresholds for HRV (ms), resting HR (bpm) and sleep (hours) apply unchanged.

Deterministic tests cover independent measurement dates, repeat readings, conflicting records, order invariance, baseline thresholds and future records outside the shared cutoff. Existing ownership, paid entitlement and private-journal tests still apply. Base44 GitHub sync remains disconnected. This work is an editor candidate. Signed-in hosted acceptance with mixed-source recovery and product presentation of conflicting measurements remain to be verified before release. Provider acceptance, paid launch and plan mutation gates remain in force.

### P0-B — Shared recovery and training views (2026-12-04)

Home, Analytics and Recovery now use the same athlete-understanding request and cache key, scoped to the authenticated account and displayed athlete. The existing device, workout and recovery invalidations refresh that cache. The frontend caches validated training and recovery projections, and each is displayed according to its own contract.

Recovery shows separate dated HRV, resting-heart-rate and sleep-duration observations. It distinguishes missing readings, conflicting readings, baselines still forming and comparisons against earlier personal medians. The existing saved-readings table remains available.

Base44 source revision `18304e4` passed 1,124 tests across 164 suites, lint, typecheck, production build and the source-map guard. Component tests exercise a backend-generated report, one request across three views, refresh after invalidation and UI isolation on account switch. Vite still warns about a 510 kB chunk. Signed-in hosted browser acceptance is pending. This milestone stays in the editor candidate until release gates pass.

### P0-B/P1-D — Private mathematical research and individual calibration

Maintain the confidential backend research register at `base44/private-science/RESEARCH_REGISTER.md`. Published mathematical background must be distinguished from user-owned implementation and novel research. Record derivations, versioned source, units, assumptions, validation, uncertainty and release state privately. No frontend imports, public assets, athlete API or LLM exposure. Evaluate bounded personalized parameter candidates against fixed and naive baselines using chronological calibration and untouched holdout observations. Treat smoothing benchmarks as research only, not fitted physiology; require identifiability and actual athlete validation before any production model or plan decision.

### Scientific knowledge base
Maintain the private scientific research library, bibliography and method catalog under `base44/private-science/`. Research references are background evidence, not independent validation of the application. Require method-level source and implementation review, uncertainty, reproducible experiments and claim governance before releasing new intelligence.