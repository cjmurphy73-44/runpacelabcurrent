# Home browser acceptance

This suite mounts the integrated `HomeTrainingWorkspace` and its real presentation logic in Chromium with deterministic fixtures.

## Safety boundary

- Only the local Vite acceptance server is allowed by the browser network guard.
- Base44 auth, provider integrations, production data and mutation paths are not part of this runner.
- Backend-connected widgets and the FitnessContext are replaced with explicit fixtures.
- The running-capability panel, Today decision summary, local calendar-day logic, dashboard greeting, Radix tabs and shared UI components remain the repository implementations.

## Coverage

- 390px mobile viewport: Home content, 44px tab targets, Today/Readiness/Last workout switching, workout detail open/close, horizontal overflow.
- 1280px desktop viewport: integrated layout, keyboard arrow navigation between tabs, horizontal overflow.
- Screenshots and traces are written to `test-results/` and uploaded by CI.

## Local execution

```sh
npm ci
npm install --no-save --package-lock=false @playwright/test@1.58.2
npx playwright install chromium
npx playwright test -c acceptance/playwright.config.mjs
```

This is fixture-only browser acceptance, not authenticated Base44 end-to-end acceptance or provider-sync verification.
