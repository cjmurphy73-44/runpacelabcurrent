// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { archiveLongImportedRecording } from '../../../base44/shared/importedRecordingArchive';
import { handleWorkoutOriginalRecording } from '../../../base44/shared/workoutOriginalRecording';

const START = Date.parse('2026-10-17T10:00:00Z');
const ID = 'imported-session-1';
function originalFit(seconds: number) {
  const definition = [0x40, 0, 0, 20, 0, 3, 253, 4, 0x86, 3, 1, 0x02, 5, 4, 0x86];
  const bytes = new Uint8Array(14 + definition.length + (seconds + 1) * 10 + 2);
  const view = new DataView(bytes.buffer);
  bytes[0] = 14;
  bytes.set([46, 70, 73, 84], 8);
  view.setUint32(4, bytes.length - 16, true);
  bytes.set(definition, 14);
  for (let i = 0; i <= seconds; i++) {
    const offset = 14 + definition.length + i * 10;
    view.setUint32(offset + 1, START / 1000 - 631065600 + i, true);
    bytes[offset + 5] = i === seconds ? 165 : 145;
    view.setUint32(offset + 6, i * 350, true);
  }
  return bytes;
}
function fixture(seconds: number) {
  const owner = { id: 'owner-synthetic' };
  const athlete = { id: 'athlete-synthetic', created_by_id: owner.id, resting_hr: 55, max_heart_rate: 190 };
  let session: any = {
    id: ID, athlete_id: athlete.id, date: '2026-10-17',
    sport: 'running', duration_seconds: seconds, duration_minutes: seconds / 60,
    avg_hr: 145, source_format: 'fit', distance_km: seconds * 0.0035,
    raw_file_url: 'private://existing-import', streams: [],
  };
  const rows: any[] = [];
  const archive = {
    filter: vi.fn(async (query: any, sort: string, limit: number) => rows.filter(row =>
      Object.entries(query).every(([k, v]) => row[k] === v))
      .sort((a,b) => sort === 'part_index' ? a.part_index - b.part_index : 0)
      .slice(0, limit)),
    bulkCreate: vi.fn(async (incoming: any[]) => { rows.push(...incoming); }),
    create: vi.fn(async (row: any) => { rows.push(row); }),
    deleteMany: vi.fn(async () => ({})),
  };
  const workoutStore = {
    get: vi.fn(async () => session),
    update: vi.fn(async (_id: string, patch: any) => { session = { ...session, ...patch }; return session; }),
  };
  const client = {
    auth: { me: async () => owner },
    entities: { WorkoutSession: workoutStore },
    asServiceRole: { entities: {
      AthleteProfile: { get: async () => athlete },
      WorkoutOriginalRecording: archive,
      WorkoutSession: workoutStore,
    } },
  };
  return { client, archive, workoutStore, athlete, owner, getSession: () => session };
}
describe('import to immutable archive to workout detail readback', () => {
  it.each([3600, 4200, 7200])('reads back a full %i-second FIT recording without inline truncation', async seconds => {
    const db = fixture(seconds);
    const bytes = originalFit(seconds);
    const archive = await archiveLongImportedRecording({
      archive: db.archive, workoutStore: db.workoutStore,
    }, {
      session: db.getSession(), ownerUserId: db.owner.id,
      format: 'fit', bytes, sampleCount: seconds + 1,
    });
    expect(archive).toMatchObject({ state: 'verified' });
    expect(db.getSession().streams).toEqual([]);
    const response = await handleWorkoutOriginalRecording(db.client, new Request('https://test.example/workoutOriginalRecording', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'read', workout_id: ID }),
    }));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({
      status: 'verified', sha256: archive.original_recording_sha256,
      analysis: { coverage: { sampleCount: seconds + 1, partial: false } },
    });
    expect(result.analysis.windows[600].at(-1).startSeconds).toBe(Math.floor((seconds - 1) / 600) * 600);
    expect(db.archive.create).toHaveBeenCalledTimes(1);
  });
});
