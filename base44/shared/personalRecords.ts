import { isRecordId } from './ownership.ts';
import { readLimitedJson } from './requestJson.ts';
import { resolveAthleteIntelligenceOwner } from './resolveAthleteIntelligenceOwner.ts';
import { athleteRowsFromResponse } from './readScopedAthleteRows.ts';
import { findDistancePBs, findPeakOutputs } from './personalBestCalculations.js';
import { readPrivateRecording } from './privateRecordingArchive.ts';
import { decodeOriginalWorkout, validOriginalWorkoutFormat } from './workoutOriginalRecording.ts';

const PAGE_SIZE = 250;
const SUMMARY_LIMIT = 5000;
const DETAIL_PER_SPORT = 18;
const ARCHIVE_BUDGET = 6;
const SPORTS = ['running', 'cycling', 'swimming'] as const;
const SUMMARY_FIELDS = [
  'id', 'athlete_id', 'sport', 'date', 'distance_km', 'duration_minutes',
  'duration_seconds', 'original_recording_sha256', 'updated_date',
];

function readRows(response: unknown, athleteId: string, limit: number) {
  const rows = athleteRowsFromResponse(response);
  if (!rows || rows.length > limit ||
      rows.some(row => row?.athlete_id !== athleteId || !isRecordId(row.id)) ||
      new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new Error('record_history_scope_unverified');
  }
  return rows;
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

async function readHistory(workouts: any, athleteId: string) {
  const rows: any[] = [];
  let cursor: string | undefined;
  while (rows.length < SUMMARY_LIMIT) {
    const scope = { athlete_id: athleteId, ...(cursor ? { id: { $gt: cursor } } : {}) };
    const page = readRows(await workouts.filter(scope, 'id', PAGE_SIZE, 0, SUMMARY_FIELDS),
      athleteId, PAGE_SIZE);
    for (const row of page) {
      if (cursor && row.id <= cursor) throw new Error('record_history_cursor_unverified');
      cursor = row.id;
      rows.push(row);
    }
    if (page.length < PAGE_SIZE) return { rows, summaryComplete: true };
  }
  const extra = readRows(await workouts.filter({
    athlete_id: athleteId, id: { $gt: cursor },
  }, 'id', 1, 0, ['id', 'athlete_id']), athleteId, 1);
  if (extra.some(row => row.id <= cursor!)) throw new Error('record_history_cursor_unverified');
  return { rows, summaryComplete: extra.length === 0 };
}

function publicCandidates(candidates: Record<string, any>) {
  return Object.fromEntries(Object.entries(candidates).map(([key, best]) => {
    if (!best) return [key, null];
    const { session, ...candidate } = best;
    return [key, { ...candidate, session: { id: session.id, date: session.date, sport: session.sport } }];
  }));
}

async function performanceRecords(entities: any, athleteId: string) {
  const workouts = entities.WorkoutSession;
  const { rows, summaryComplete } = await readHistory(workouts, athleteId);
  const today = new Date().toISOString().slice(0, 10);
  const seasonStart = today.slice(0, 4) + '-01-01';
  const activity = rows.filter(row => isCalendarDate(row.date) && row.date <= today);
  activity.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));

  // Balance the detail budget across disciplines. Every valid summary still
  // contributes to whole-session bests, including workouts outside this set.
  const groups = SPORTS.map(sport => activity.filter(row => row.sport === sport));
  const candidates = Array.from({ length: DETAIL_PER_SPORT }, (_, index) =>
    groups.flatMap(group => group[index] ? [group[index]] : []),
  ).flat();
  const changed = new Set<string>();
  let detailCount = 0;
  let originalsChecked = 0;
  let detailedUnavailable = false;
  let archiveReads = 0;
  for (let offset = 0; offset < candidates.length; offset += 3) {
    const batch = candidates.slice(offset, offset + 3);
    const ids = batch.map(row => row.id);
    let details: any[];
    try {
      details = readRows(await workouts.filter({ athlete_id: athleteId, id: { $in: ids } },
        'id', ids.length, 0, [...SUMMARY_FIELDS, 'streams']), athleteId, ids.length);
      if (details.some(detail => !ids.includes(detail.id))) throw new Error('record_detail_scope_unverified');
    } catch {
      detailedUnavailable = true;
      continue;
    }
    for (const row of batch) {
      const detail = details.find(item => item.id === row.id);
      if (!detail || SUMMARY_FIELDS.some(field => detail[field] !== row[field])) {
        detailedUnavailable = true;
        changed.add(row.id);
        continue;
      }
      if (entities.WorkoutOriginalRecording && archiveReads < ARCHIVE_BUDGET &&
          typeof row.original_recording_sha256 === 'string' &&
          /^[0-9a-f]{64}$/.test(row.original_recording_sha256)) {
        archiveReads++;
        try {
          const bytes = await readPrivateRecording(entities.WorkoutOriginalRecording, {
            athlete_id: athleteId, session_id: row.id,
          }, validOriginalWorkoutFormat, false, row.original_recording_sha256);
          const decoded = bytes ? decodeOriginalWorkout(bytes) : null;
          if (!decoded || !decoded.stream.length) throw new Error('original_unavailable');
          row.streams = decoded.stream;
          row.recordingEvidence = 'original_digest_verified';
          detailCount++;
          originalsChecked++;
          continue;
        } catch {
          detailedUnavailable = true;
        }
      }
      if (Array.isArray(detail.streams) && detail.streams.length >= 20 &&
          detail.streams.length <= 3600) {
        row.streams = detail.streams;
        detailCount++;
      }
    }
  }
  const bySport = Object.fromEntries(SPORTS.map((sport, index) => {
    const group = groups[index].filter(row => !changed.has(row.id));
    return [sport, {
      best: publicCandidates(findDistancePBs(group, sport)),
      seasonal: publicCandidates(findDistancePBs(group, sport, row => row.date >= seasonStart)),
    }];
  }));
  const peaks = findPeakOutputs(activity);
  return {
    rowsChecked: rows.length, summaryComplete: summaryComplete && changed.size === 0,
    changedDuringScan: changed.size, detailedCount: detailCount, originalsChecked,
    detailCandidates: candidates.length, detailedUnavailable, bySport,
    peaks: { power: publicCandidates(peaks.power), pace: publicCandidates(peaks.pace) },
  };
}

const respond = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});

export async function handlePersonalRecords(base44: any, request: Request) {
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  const user = await base44.auth.me().catch(() => null);
  if (!user?.id) return respond({ error: 'Sign in to view personal records' }, 401);
  const body: any = await readLimitedJson(request, 1024).catch(() => null);
  if (!body || !isRecordId(body.athlete_id) || Object.keys(body).length !== 1) {
    return respond({ error: 'A valid athlete profile is required' }, 400);
  }
  try {
    const athlete = await resolveAthleteIntelligenceOwner(base44, user, body.athlete_id);
    if (!athlete) return respond({ error: 'Athlete not found' }, 404);
    return respond(await performanceRecords(base44.asServiceRole.entities, athlete.id));
  } catch {
    return respond({ error: 'Saved record history could not be verified' }, 503);
  }
}
