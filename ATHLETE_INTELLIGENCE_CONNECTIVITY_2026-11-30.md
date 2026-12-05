# Athlete Intelligence Connectivity Map - 30 November 2026

## Verified application pathways

1. Device sync (Garmin/COROS), FIT/TCX/CSV uploads, OCR and manual workouts -> owner-scoped WorkoutSession records; source metadata is preserved when available. Provider-specific normalization and original recording storage remain separate ingestion components.
2. Owner-scoped saved workout history -> shared **readScopedAthleteRows** reader for Home athleteUnderstanding, AI Deep Dive and micro-adjustment previews. This reader paginates at 250, requires athlete ownership and workout row identity, refuses incomplete 2000-row boundaries, and never treats a malformed response as no workouts.
3. Evidence -> **buildCombinedAthleteUnderstanding** is the common deterministic sport-aware source for Home and AI Deep Dive. **buildCoachingEvidence** now also uses the same derived matched-sport observations, while retaining its existing compact recovery summary. This is descriptive and does not authorize training writes.
4. Plan creation -> **trainingPlanEvidence** + **readTrainingPlanHistory**, with deterministic periodization and athlete review before activation. Plan creation's bounded history reader remains separately implemented and must stay contract-aligned with the common reader; no false claim of complete code unification.
5. Successful local imports -> **invalidateAthleteTrainingViews** refreshes React Query workout-history, athlete-understanding and metrics caches. Garmin/COROS synchronization already invalidates these caches independently. Home's initial traditional workout state is read on component mount and through explicit refresh, not automatically updated by every background webhook while the page remains open.
6. Women's-health journal -> optional owner-only **athleteHealthJournal** service, explicit consent, private entries, descriptive counts, export and active-storage deletion. Intentionally **not linked** into shared workout history, coach dashboard, AI prompts or training plans. Separate athlete consent and privacy acceptance are necessary before any future cross-data insights.

## Known limitations

- Real authenticated device-to-Home-to-coach-to-plan tests on production athlete accounts have **not** been executed. Synthetic HTTP integration and React component tests do not prove actual provider delivery, wearable recording quality or production user experience.
- Server-side provider webhooks may update workouts while an existing browser tab stays stale until refresh or focus; a durable server-to-client revision event / polling contract is not established.
- Plan generation and the existing client dashboard have additional legacy read paths and UI state. Full consolidation across all views is a follow-up project, rather than proof they are presently a single state machine.
- Micro-adjustment **approval writes remain disabled**; preview is observational, user review is required.
- Some legacy loaders still request specific projections of workout rows. Their fields, sport units, timestamps and provenance must continue to be audited.
- The women's-health journal is separate on purpose. No coach or AI use is authorized and backup purge retention is not certified.
- Shared read limits of 2000 recent sessions and 1000 daily records are explicit availability boundaries. Reaching a boundary causes a truthful unavailable state; it must not silently return a partial trend.

## Acceptance tests

- `athleteConnectivityContract.test.ts`: 0 through 1251 sessions, 2000 cap, foreign row, duplicate ID, malformed page, safe recovery rows and invalidation keys.
- `coachingEvidenceConnectivity.test.ts`: matched swimming observations equal Home/Deep Dive deterministic metrics, without private notes or journal data.
- `launchAuthorization.test.js`: 501-session micro-adjustment preview and foreign page-three denial before model or writes, plus plan gates.
- `BulkWorkoutImport.test.jsx`: confirmed partial import refreshes actual React Query evidence and workout-history views.

### Product principle

**One athlete, one authoritative history, one deterministic evidence layer, distinct role-appropriate views, and no cross-domain data access without explicit authority.** Never treat a published app, a green test suite, or an empty error-log query as proof of real-world end-to-end acceptance.
