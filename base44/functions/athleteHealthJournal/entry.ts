import { createClientFromRequest } from 'npm:@base44/sdk@0.8.63';
import { env } from '../../shared/oauth.ts';
import { handleAthleteHealthJournal } from '../../shared/athleteHealthJournal.ts';

// Optional owner-only private journal release. Collection requires a verified
// explicit consent record and remains isolated from coaches, AI, analytics,
// training plans and automations. No inferred phase or training prescription.
// Active data deletion is verified; provider backup purge is NOT claimed.
Deno.serve((req: Request) =>
  handleAthleteHealthJournal(createClientFromRequest(req), req, env('PRIVATE_HEALTH_JOURNAL') === 'enabled')
);
