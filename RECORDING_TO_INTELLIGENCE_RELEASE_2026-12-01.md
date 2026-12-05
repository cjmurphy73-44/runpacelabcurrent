# Recording-to-Intelligence Integration Release — 2026-12-01

## Release scope

1. **Recorded source identity and quality**. Workout Detail now presents read-only elapsed-time, heart-rate and power-channel coverage independently, distinguishing summary-only, partial inline, usable inline, original-file reference, and *successful verified original readback*. The existence of a provider ID or SHA hash alone cannot claim complete archival preservation.
2. **Consistent telemetry acceptance**. Browser and Base44 ingestion now share stricter physiologically plausible HR (30–250 bpm) and power (0–2500 W) channel rules, reject negative timestamps, and preserve valid zero-watt coasting. A dense cycling power recording remains useful without masquerading as HR-zone evidence.
3. **HR-zone evidence**. Time-in-zone from inline streams requires 80% valid HR-duration coverage, at least 60 recorded HR seconds, eligible channel timestamps, and athlete-specific HR anchors or valid stored zone bounds. Incomplete and invalid stored zone bins cannot invent a zone distribution. Original files are read through existing owner-only verified readback endpoints when the inline recording cannot establish the needed evidence.
4. **Training-load display**. On Workout Detail the stored daily CTL/ATL/TSB curves are explicitly *modelled load*, not directly measured fitness or attributable impact from one workout. Invalid/foreign/duplicate records and failed reads are distinguished from genuinely not-calculated data. Previous-day deltas only use the actual preceding calendar day.
5. **Shared coaching and planning evidence**. Coach observational state and generated plan draft now carry only aggregate recording-source counts and explicitly state original archive readback is unverified in those broad-history APIs. No raw files, provider activity IDs, workouts with private notes, or women's-health journal data are routed into these new evidence summaries.
6. **Post-workout AI caution**. Prompts explicitly separate summary-estimated load from reported HR-stream load; unrecorded numerical metrics are labelled unavailable. An unverified or summary-only workout no longer receives a fabricated default "moderate" intensity classification. The model is an interpreter, not an authoritative science calculation.

## Safety and remaining acceptance

- No account, workout, recovery, menstrual journal, billing, credential or original-recording data was deleted or modified by this sprint. New source-quality calculations are observational.
- Synthetic tests verify data guards and UI behaviour. They **do not** prove the full files were historically retained by Garmin/COROS or that every production recording has a valid durable manifest.
- Real authenticated end-to-end acceptance with owner and separate athlete accounts, iOS/iPad browsers and live Garmin/COROS webhook/file delivery is still outstanding.
- Original-file proof currently requires the pre-existing owner-scoped recording readback operations per workout. A catalogue-wide manifest audit and host-specific durability verification are still needed.
- Pre-existing training plans can contain older AI wording and previously saved intensity classifications. This sprint does not silently rewrite or erase historical content.
- The private women's-health journal remains separate from coaching and general analytics; no cross-data consent scope was expanded.

## Release gate

Full project typecheck, eslint, production build, all automated tests, clean Git state, no production source maps, restore checkpoint, and exact deployed commit verification. Any failure stops deployment.
