// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { handlePersonalRecords } from '../../../base44/shared/personalRecords';
import { savePrivateRecording } from '../../../base44/shared/privateRecordingArchive';
import { validOriginalWorkoutFormat } from '../../../base44/shared/workoutOriginalRecording';

const athleteId = 'athlete-1';
const owner = 'owner-1';
const workout = (id: string, sport = 'running', fields = {}) => ({
  id, athlete_id: athleteId, sport, date: '2025-12-01',
  distance_km: 5, duration_seconds: 1500, ...fields,
});

function fixture(rows: any[], userId = owner) {
  const stored: any[] = [];
  const archive = {
    filter: vi.fn(async (query: any, _sort: string, limit: number) =>
      stored.filter(row => Object.entries(query).every(([key, value]) => row[key] === value)).slice(0, limit)),
    bulkCreate: vi.fn(async (incoming: any[]) => { stored.push(...incoming); }),
    create: vi.fn(async (row: any) => { stored.push(row); }),
    deleteMany: vi.fn(async () => {}),
  };
  const filter = vi.fn(async (scope: any, _sort: string, limit: number, offset: number, fields: string[]) => {
    if (scope.athlete_id !== athleteId || offset !== 0) throw new Error('unscoped fixture call');
    const page = rows.filter(row => scope.id?.$in ? scope.id.$in.includes(row.id) :
      !scope.id?.$gt || row.id > scope.id.$gt).sort((a, b) => a.id.localeCompare(b.id));
    return { data: page.slice(0, limit).map(row =>
      Object.fromEntries(fields.filter(field => field in row).map(field => [field, row[field]]))) };
  });
  const base44 = {
    auth: { me: async () => userId ? { id: userId } : null },
    asServiceRole: { entities: {
      AthleteProfile: { get: async () => ({ id: athleteId, created_by_id: owner }) },
      User: { get: async () => ({ id: userId }) },
      WorkoutSession: { filter }, WorkoutOriginalRecording: archive,
    } },
  };
  return { filter, archive, stored, request: () => handlePersonalRecords(base44,
    new Request('https://example.test/personalRecords', {
      method: 'POST', body: JSON.stringify({ athlete_id: athleteId }),
    })) };
}

function fit(samples: number) {
  const definition = [0x40,0,0,20,0,3,253,4,0x86,3,1,0x02,5,4,0x86];
  const bytes = new Uint8Array(14 + definition.length + samples * 10 + 2);
  const view = new DataView(bytes.buffer);
  bytes[0] = 14;
  bytes.set([46,70,73,84], 8);
  bytes.set(definition, 14);
  view.setUint32(4, bytes.length - 16, true);
  for (let i = 0; i < samples; i++) {
    const offset = 14 + definition.length + i * 10;
    view.setUint32(offset + 1, 1_135_296_000 + i, true);
    bytes[offset + 5] = 140;
    view.setUint32(offset + 6, i * 375, true);
  }
  return bytes;
}

describe('authenticated server personal records', () => {
  it('scans 521 summaries, finds the old 5K, and returns a swimming best and compact result', async () => {
    const rows = Array.from({ length: 519 }, (_, i) => workout(
      'w' + String(i).padStart(4, '0'), 'running', { date: '2026-01-02', duration_seconds: 1800 },
    ));
    rows.push(workout('w-old'), workout('w-swim', 'swimming', { distance_km: 0.4, duration_seconds: 480 }));
    const app = fixture(rows);
    const response = await app.request();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const text = await response.text();
    const result = JSON.parse(text);
    expect(result).toMatchObject({ rowsChecked: 521, summaryComplete: true, detailCandidates: 19 });
    expect(result.bySport.running.best['5k']).toMatchObject({
      timeMinutes: 25, session: { id: 'w-old' }, source: 'whole_session_summary',
    });
    expect(result.bySport.swimming.best['swim-400']).toMatchObject({ timeMinutes: 8 });
    expect(text.length).toBeLessThan(5000);
    expect(text).not.toContain('athlete_id');
    expect(text).not.toContain('streams');
    const summaryCalls = app.filter.mock.calls.filter(([, , , , fields]) => !fields.includes('streams'));
    expect(summaryCalls).toHaveLength(3);
    expect(app.filter.mock.calls.filter(([, , , , fields]) => fields.includes('streams'))).toHaveLength(7);
  });

  it('discloses a scan ceiling without calling a checked subset a complete history', async () => {
    const app = fixture(Array.from({ length: 5001 }, (_, i) =>
      workout('x' + String(i).padStart(5, '0'), 'yoga')));
    expect(await (await app.request()).json()).toMatchObject({
      rowsChecked: 5000, summaryComplete: false, detailCandidates: 0,
    });
    expect(app.filter).toHaveBeenCalledTimes(21);
  });

  it('reconstructs 7201 samples on the server and labels a verified original split', async () => {
    const row = { ...workout('run', 'running', { duration_seconds: 7200, distance_km: 27 }), original_recording_sha256: '' };
    const app = fixture([row]);
    const bytes = fit(7201);
    const saved = await savePrivateRecording(app.archive, { athlete_id: athleteId, session_id: row.id },
      owner, bytes, validOriginalWorkoutFormat);
    expect(saved.byteLength).toBe(bytes.byteLength);
    row.original_recording_sha256 = app.stored.find(item => item.kind === 'manifest').sha256;
    const result = await (await app.request()).json();
    expect(result.originalsChecked).toBe(1);
    expect(result.bySport.running.best['5k']).toMatchObject({
      source: 'timestamped_recording', verifiedOriginal: true, session: { id: 'run' },
    });
    const part = app.stored.find(item => item.kind === 'part');
    part.data_b64 = 'A'.repeat(part.data_b64.length);
    const corrupt = await (await app.request()).json();
    expect(corrupt).toMatchObject({ originalsChecked: 0, detailedUnavailable: true });
    expect(corrupt.bySport.running.best['5k']).toBeNull();
  });

  it('excludes a changed candidate while preserving unrelated summary records', async () => {
    const app = fixture([workout('run'), workout('swim', 'swimming', { distance_km: 0.4, duration_seconds: 480 })]);
    app.filter.mockImplementationOnce(async () => ({ data: [
      workout('run'), workout('swim', 'swimming', { distance_km: 0.4, duration_seconds: 480 }),
    ] }));
    app.filter.mockResolvedValueOnce({ data: [
      workout('run', 'running', { duration_seconds: 1600 }),
      workout('swim', 'swimming', { distance_km: 0.4, duration_seconds: 480 }),
    ] });
    const data = await (await app.request()).json();
    expect(data).toMatchObject({ changedDuringScan: 1, summaryComplete: false });
    expect(data.bySport.running.best['5k']).toBeNull();
    expect(data.bySport.swimming.best['swim-400']).toMatchObject({ timeMinutes: 8 });
  });

  it('denies unrelated users before reads and rejects foreign rows in a scoped result', async () => {
    const foreign = fixture([workout('run')], 'foreign');
    expect((await foreign.request()).status).toBe(404);
    expect(foreign.filter).not.toHaveBeenCalled();
    const malformed = fixture([workout('foreign', 'running', { athlete_id: 'other' })]);
    expect((await malformed.request()).status).toBe(503);
  });
});
