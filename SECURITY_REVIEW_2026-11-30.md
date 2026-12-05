# TrainPaceLab Security Review - 30 November 2026

Scope: Base44 production app source. This is a source-code and synthetic-security acceptance review, **not** a forensic incident investigation or a penetration test. Do not infer that an attack, data exposure, or account compromise has occurred, nor that none has occurred, from a passing test suite.

## Coverage performed
- Enumerated 58 backend function entrypoints for authorization/service-role patterns.
- Inspected 31 entity schemas for absent/permissive access-policy declarations. `User` is platform-managed, so no app-defined CRUD policy is expected there; confirm actual runtime policy in hosted acceptance.
- Examined high-risk operations: destructive user and athlete erasure, private journals, OAuth token handling, untrusted file fetches, provider webhook ingress, historical workout imports, access-code issuance, Stripe checkout/webhook, and dashboard developer guard.
- Ran owner/foreign/anonymous synthetic tests for the two destructive handlers, including partial-failure scenarios.
- Existing tests cover Stripe signature/mode handling, FIT archive readback, provider identities, source validity, journal data rights, and sync failures. These tests do **not** substitute for an RLS penetration test using distinct hosted accounts.

## Source fixes in this security sprint
1. `resetAthleteData`: now owner-only, POST-only, requires exact deletion confirmation, scopes every table by the verified profile ID, reports partial erasures, and never authorizes another athlete merely because a caller is an admin.
2. `deleteAccount`: now explicit-confirmation, POST-only, retains user and profile when any earlier erasure fails, and includes per-athlete private journal and consent. Multi-table deletion is not atomic; partial failures are visible and retryable.
3. `workoutWebhook`: FIT URL fetches reject HTTP redirects and enforce a byte limit plus a timeout. Unavailable or oversized originals do not silently fall through to unverified user-supplied workout summaries.
4. Garmin/COROS: OAuth token failures do not log or echo raw provider response bodies. COROS error detail is reduced to an allowed error code; Garmin returns status only.
5. `DeveloperGuard`: legacy localStorage-controlled client guard replaced with session-derived role; it remains a presentation control only. Every privileged server action must perform independent authorization.

## Open security risks and required acceptance
| Priority | Area | Unresolved question / required evidence |
| --- | --- | --- |
| P0 before claiming breach-free | Forensics | Need authorized hosted security/audit logs, access logs, account/session events, deployment and credential-change history, data export logs, and an incident investigation window. Source inspection alone cannot prove a breach or absence of one. |
| P1 | Access codes | In-memory attempt limiter is per-worker, not distributed; optimistic `updateMany` requires authoritative affected-row confirmation under concurrency. Need hosted concurrency tests and durable shared limiter/claim semantics. |
| P1 | Stripe webhook | Signature/timestamp validation is in source, but event-id pre-read failure can fail open; multiple concurrent deliveries and event ordering require durable idempotency and synthetic billing-lifecycle replay acceptance. No changes to live billing were made here. |
| P1 | Destructive data rights | Confirm all entities, stored files and backups under hosted service-role permissions. `deleteMany` acknowledgements are not independently verified by post-deletion readback and multi-entity actions are not transactional. |
| P1 | Generic personal webhook | Legacy query-string API keys may appear in intermediary URLs/logs. Migrate to header-only authentication with coordinated client updates and key rotation. |
| P1 | File fetch SSRF | URL hostname validation, redirect blocking and byte limits help but do not eliminate DNS rebinding or third-party host compromise; enforce egress-level controls and a trusted-host policy as available. |
| P1 | RLS isolation | Run hosted anonymous/owner/foreign/coach/admin tests on every sensitive entity, especially raw archives, subscriptions, consent and connection tokens. Inspect actual platform policy rather than relying only on schema JSON. |
| P1 | Private women's health | Collection remains disabled. Verify explicit consent, immutable audit, retention, exports, deletion, backups and privacy of AI prompts before enabling. |
| P2 | Dependencies | Perform a dependency vulnerability/license audit with a current trusted advisory registry and assess build/deployment provenance. No runtime secrets or tokens should be exported in the report. |

## Release policy
Use controlled incremental release only after typecheck, lint, production build, all tests and high-risk security regressions pass. Preserve an explicit checkpoint. Do not change production billing, OAuth credentials, real user data, role entitlements, or enabled collection flags as part of source-only audit.

## User-safety follow-up: billing and public ingress hardening (30 November 2026)

- Stripe webhook refuses to process signed events when the event ledger cannot be read or its state is ambiguous; ledger writes are no longer silently ignored. Failed writes cause retriable 503 responses, rather than falsely acknowledging delivery.
- Access-code redemption requires an explicit one-row conditional database update acknowledgement plus a uniquely matched post-claim readback. Unknown/ambiguous Base44 `updateMany` return types now block entitlement grants. Codes do not override subscriptions already linked to Stripe. **Hosted updateMany response semantics and distributed concurrency still need verification.** This may cause some legitimate beta redemptions to return 503 until the database's atomic claim contract is proven.
- Public Strava-shaped webhook notifications require the configured HMAC signature. Unsigned events no longer trigger sync work. **Strava pushes that lack this signature will be rejected** until an independently verified provider callback scheme is implemented. OAuth/manual sync is separate.
- Personalized webhook API keys are now accepted in `X-Api-Key` headers only, never in URL query strings. Existing secret key values remain valid in the header; webhook integrations using `?key=` must change their request configuration. Previously transmitted URL keys should be considered candidates for planned credential rotation, which was not performed during this source-only sprint.
- Synthetic tests cover ledger read/write outages, ambiguous conditional claims, malformed signatures and rejected URL-key requests. There was no live Stripe charge, live access-code redemption, credential rotation, or private athlete read.

## Remaining hard limits

The Stripe event filter and creation are still separate non-atomic operations; same-event concurrent deliveries and out-of-order subscription updates require a durable unique event claim/ordering mechanism. Distributed redeem attempt limits are not yet enforced by a shared datastore. Server-side query URL key migration is breaking for legacy personal webhook callers by design. Neither these controls nor source tests demonstrate absence of a breach. Hosted permission/forensics verification remains open.

## Audit limitations
This review inspected the current Base44 app repository and selected high-risk code paths, not every possible hosted configuration, connected provider, database row or historical deployment. The static count of functions/entities does not imply complete manual review of each line. No unauthorized live data, private credentials, platform logs outside read-only function error summaries, or real athlete records were accessed.
