// Retired legacy direct-write AI replan entrypoint.
//
// A scheduled-session deviation is useful evidence for an athlete-reviewed
// proposal, but NEVER authorizes the server to mutate other plan sessions.
// The original automatic algorithm remains in Git history for migration audit.
// New approvals must use the signed preview/approve boundary after hosted
// verification and explicit consent.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { getAuthorizedAthlete, isRecordId } from '../../shared/ownership.ts';

Deno.serve(async (req: Request) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  const respond = (body: object, status: number) => Response.json(body, { status, headers });
  if (req.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user?.id) return respond({ error: 'Unauthorized' }, 401);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(k => k !== 'session_id') ||
        !isRecordId(body.session_id)) return respond({ error: 'Invalid session' }, 400);

    const session = await base44.asServiceRole.entities.TrainingPlanSession.get(body.session_id).catch(() => null);
    if (!session || session.id !== body.session_id || !isRecordId(session.athlete_id)) {
      return respond({ error: 'Session not found' }, 404);
    }
    const athlete = await getAuthorizedAthlete(base44, user, session.athlete_id);
    if (!athlete || athlete.created_by_id !== user.id) return respond({ error: 'Session not found' }, 404);
    return respond({
      state: 'athlete_approval_required',
      error: 'Automatic changes to future sessions are disabled. Review a coaching proposal in your training plan.',
      changed: false,
    }, 409);
  } catch {
    return respond({ error: 'Request could not be completed' }, 503);
  }
});
