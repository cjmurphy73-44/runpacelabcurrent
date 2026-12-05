import { athleteRowsFromResponse } from './readScopedAthleteRows.ts';
import { isCompleteCorosFit } from './corosRecordingArchive.ts';
import { readPrivateRecording } from './privateRecordingArchive.ts';
import { archiveLongImportedRecording } from './importedRecordingArchive.ts';

// Reconcile an imported COROS original only to one exact, confirmed provider
// identity. A same-day duration/distance match is not sufficient for attaching
// immutable private recording bytes. No claim of a full archive on failures.
export interface CorosArchiveCandidate {
  athlete_id: string;
  owner_user_id: string;
  date: string;
  sport: string;
  provider_activity_id: string;
  bytes: Uint8Array | null;
  sample_count: number;
}
export async function archiveConfirmedCorosHistory(
  deps: { archive: any; workoutStore: any },
  candidates: CorosArchiveCandidate[],
  budget = 3,
) {
  const result = { verified: 0, existing_link: 0, unavailable: 0, deferred: 0 };
  if (!Array.isArray(candidates) || !Number.isInteger(budget) || budget < 0 || budget > 8)
    return { ...result, unavailable: 1 };
  let attempts = 0;
  for (const candidate of candidates) {
    if (!candidate || !/^[0-9]{1,8}:[0-9]{1,24}$/.test(candidate.provider_activity_id) ||
        !candidate.athlete_id || !candidate.owner_user_id ||
        !/^\d{4}-\d{2}-\d{2}$/.test(candidate.date) ||
        !candidate.sport || !Number.isSafeInteger(candidate.sample_count) ||
        candidate.sample_count <= 3600) {
      result.unavailable++;
      continue;
    }
    if (attempts >= budget) { result.deferred++; continue; }
    attempts++;
    try {
      const sessions = athleteRowsFromResponse(await deps.workoutStore.filter({
        athlete_id: candidate.athlete_id,
        date: candidate.date,
        source_provider: 'coros',
        provider_activity_id: candidate.provider_activity_id,
      }, '-created_date', 3));
      if (!Array.isArray(sessions) || sessions.length !== 1 ||
          sessions[0]?.athlete_id !== candidate.athlete_id ||
          sessions[0]?.created_by_id !== candidate.owner_user_id ||
          sessions[0]?.source_provider !== 'coros' ||
          sessions[0]?.provider_activity_id !== candidate.provider_activity_id ||
          sessions[0]?.date !== candidate.date || sessions[0]?.sport !== candidate.sport ||
          !sessions[0]?.id) {
        result.unavailable++;
        continue;
      }
      const session = sessions[0];
      if (session.original_recording_sha256) {
        const original = await readPrivateRecording(deps.archive, {
          athlete_id: session.athlete_id, session_id: session.id,
        }, isCompleteCorosFit, false, session.original_recording_sha256);
        if (original) result.existing_link++;
        else result.unavailable++;
        continue;
      }
      const archived = await archiveLongImportedRecording(deps, {
        session,
        expectedIdentity: {
          provider: 'coros', activityId: candidate.provider_activity_id,
          date: candidate.date, sport: candidate.sport,
        },
        ownerUserId: candidate.owner_user_id,
        format: 'fit',
        bytes: candidate.bytes,
        sampleCount: candidate.sample_count,
      });
      if (archived.state === 'verified') result.verified++;
      else result.unavailable++;
    } catch {
      result.unavailable++;
    }
  }
  return result;
}
