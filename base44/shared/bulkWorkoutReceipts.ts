import { athleteRowsFromResponse } from './readScopedAthleteRows.ts';
import { isRecordId } from './ownership.ts';

const identity = (row: any) => JSON.stringify([
  row.date, row.sport, row.duration_minutes, row.distance_km ?? null,
  row.recording_started_at ?? null,
]);

export async function writeBulkWorkoutReceipts(
  candidates: { session: any; fileName: string }[],
  athleteId: string,
  create: (sessions: any[]) => Promise<unknown>,
  seenIds = new Set<string>(),
) {
  const inputs = new Map<string, number>();
  for (const { session } of candidates) {
    const key = identity(session);
    inputs.set(key, (inputs.get(key) ?? 0) + 1);
  }
  let rows: any[] = [];
  try {
    const response = athleteRowsFromResponse(await create(candidates.map(entry => entry.session)));
    if (response && response.length <= candidates.length) rows = response;
  } catch {
    // An interrupted operation may still have written rows.
  }
  const ids = new Map<string, number>();
  const matching = new Map<string, any[]>();
  for (const row of rows) {
    if (!isRecordId(row?.id)) continue;
    ids.set(row.id, (ids.get(row.id) ?? 0) + 1);
    if (row.athlete_id !== athleteId || seenIds.has(row.id)) continue;
    const key = identity(row);
    const group = matching.get(key) ?? [];
    group.push(row);
    matching.set(key, group);
  }
  const saved: { id: string; date: string; sport: string; summary_only: boolean }[] = [];
  const uncertain: { file_name: string; error: string }[] = [];
  for (const { session, fileName } of candidates) {
    const key = identity(session);
    const matches = matching.get(key);
    const row = matches?.[0];
    if (inputs.get(key) === 1 && matches?.length === 1 && ids.get(row.id) === 1) {
      saved.push({
        id: row.id, date: session.date, sport: session.sport,
        summary_only: !row.original_recording_sha256 &&
          (!Array.isArray(session.streams) || session.streams.length === 0),
      });
      seenIds.add(row.id);
    } else {
      uncertain.push({ file_name: fileName, error: 'Workout could not be confirmed. Check Workouts before retrying.' });
    }
  }
  return { saved, uncertain };
}
