import { isCompleteCorosFit } from './corosRecordingArchive.ts';
import {
  MAX_PRIVATE_RECORDING_BYTES, hashRecording, readPrivateRecording, savePrivateRecording,
} from './privateRecordingArchive.ts';

const MAX_ARCHIVE_SAMPLES = 28800;
const formatMatches = (bytes: Uint8Array, format: string) =>
  format === 'fit' ? isCompleteCorosFit(bytes) :
  format === 'tcx' && /<TrainingCenterDatabase\b/.test(
    new TextDecoder().decode(bytes.subarray(0, 2048)),
  );

export type ImportedArchiveResult = {
  state: 'verified' | 'not_required' | 'unavailable';
  reason: string;
  original_recording_sha256?: string;
};

// Called only after the caller has created an owned WorkoutSession. The archive
// is immutable and checksum-verifies every stored part before manifest publish.
// The session pointer is only accepted after a second saved-session readback.
// Failure NEVER claims the inline cache is a full recording.
export async function archiveLongImportedRecording(
  deps: { archive: any; workoutStore: any },
  input: {
    session: { id: string; athlete_id: string; original_recording_sha256?: string };
    ownerUserId: string;
    expectedIdentity?: { provider: string; activityId: string; date: string; sport: string };
    format: string;
    bytes: Uint8Array | null;
    sampleCount: number;
  },
): Promise<ImportedArchiveResult> {
  const { session, ownerUserId, expectedIdentity, format, bytes, sampleCount } = input;
  if (sampleCount <= 3600) return { state: 'not_required', reason: 'inline_stream_eligible' };
  if (!Number.isInteger(sampleCount) || sampleCount > MAX_ARCHIVE_SAMPLES ||
      sampleCount < 1) return { state: 'unavailable', reason: 'sample_count_unsupported' };
  if (!bytes || bytes.byteLength < 14 || bytes.byteLength > MAX_PRIVATE_RECORDING_BYTES)
    return { state: 'unavailable', reason: 'original_file_exceeds_private_archive_limit' };
  if (!ownerUserId || !session?.id || !session?.athlete_id ||
      !formatMatches(bytes, format)) return { state: 'unavailable', reason: 'original_file_invalid' };
  if (!deps.archive || !deps.workoutStore?.get || !deps.workoutStore?.update)
    return { state: 'unavailable', reason: 'archive_backend_unavailable' };
  try {
    // Own an ArrayBuffer-backed copy before passing bytes to the archive API.
    const original = new Uint8Array(bytes);
    const sha256 = await hashRecording(original);
    const scope = { athlete_id: session.athlete_id, session_id: session.id };
    const validate = (candidate: Uint8Array) => formatMatches(candidate, format);
    const matchesWorkout = (row: any) => row?.id === session.id &&
      row?.athlete_id === session.athlete_id &&
      (!row.created_by_id || row.created_by_id === ownerUserId) &&
      (!expectedIdentity || (
        row.created_by_id === ownerUserId &&
        row.source_provider === expectedIdentity.provider &&
        row.provider_activity_id === expectedIdentity.activityId &&
        row.date === expectedIdentity.date && row.sport === expectedIdentity.sport
      ));
    const readWorkout = async () => {
      const response = await deps.workoutStore.get(session.id);
      return response?.id ? response : response?.data;
    };
    const initial = await readWorkout();
    if (!matchesWorkout(initial) ||
        (initial.original_recording_sha256 && initial.original_recording_sha256 !== sha256)) {
      return { state: 'unavailable', reason: 'workout_changed_before_publication' };
    }

    // An earlier attempt may have completed the archive even if updating the
    // workout timed out. Reuse verified bytes instead of writing another copy.
    const existing = await readPrivateRecording(
      deps.archive, scope, validate, false, initial.original_recording_sha256 || undefined,
    );
    if (existing && await hashRecording(existing) !== sha256) {
      return { state: 'unavailable', reason: 'archive_original_conflict' };
    }
    if (!existing) {
      const saved = await savePrivateRecording(deps.archive, scope, ownerUserId, original, validate);
      if (await hashRecording(saved) !== sha256) {
        return { state: 'unavailable', reason: 'archive_readback_failed' };
      }
    }
    const before = await readWorkout();
    if (!matchesWorkout(before) ||
        (before.original_recording_sha256 && before.original_recording_sha256 !== sha256)) {
      return { state: 'unavailable', reason: 'workout_changed_before_publication' };
    }
    if (!before.original_recording_sha256) {
      try {
        await deps.workoutStore.update(session.id, { original_recording_sha256: sha256 });
      } catch {
        // Timeouts can commit writes. Check the persisted value rather than
        // assuming either failure or success.
      }
    }
    const confirmed = await readWorkout();
    if (!matchesWorkout(confirmed) ||
        confirmed?.original_recording_sha256 !== sha256) {
      return { state: 'unavailable', reason: 'workout_archive_link_not_verified' };
    }
    return { state: 'verified', reason: 'original_bytes_and_link_read_back',
      original_recording_sha256: sha256 };
  } catch {
    return { state: 'unavailable', reason: 'archive_write_or_readback_failed' };
  }
}
