// Production safety boundary: legacy AI replanning cannot modify future sessions.
// Re-enable changes only through separately verified signed athlete approval.
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { getAuthorizedAthlete, isRecordId } from '../../shared/ownership.ts';

Deno.serve(async (req: Request) => {
  const respond = (data: object, status: number) => Response.json(data, {
    status, headers: { 'Cache-Control': 'private, no-store' },
  });
  if (req.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user?.id) return respond({ error: 'Unauthorized' }, 401);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(key => key !== 'session_id') ||
        !isRecordId(body.session_id)) return respond({ error: 'Invalid session' }, 400);
    const session = await base44.asServiceRole.entities.TrainingPlanSession.get(body.session_id).catch(() => null);
    if (!session || session.id !== body.session_id || !isRecordId(session.athlete_id))
      return respond({ error: 'Session not found' }, 404);
    const athlete = await getAuthorizedAthlete(base44, user, session.athlete_id);
    if (!athlete || athlete.created_by_id !== user.id)
      return respond({ error: 'Session not found' }, 404);
    return respond({
      state: 'athlete_approval_required',
      changed: false,
      error: 'Automatic plan changes are disabled. Review future adjustments in your training plan.',
    }, 409);
  } catch {
    return respond({ error: 'Request could not be completed' }, 503);
  }
});
