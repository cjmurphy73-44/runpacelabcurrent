import { describe, expect, it, vi } from 'vitest';
import { archiveLongImportedRecording } from '../../../base44/shared/importedRecordingArchive';

const scope = { id: 'workout-1', athlete_id: 'athlete-1' };
function fitBytes() {
  const bytes = new Uint8Array(14);
  bytes[0] = 12;
  bytes.set([46, 70, 73, 84], 8);
  return bytes;
}
function archiveFixture(options: { missingLink?: boolean; failArchive?: boolean; foreign?: boolean } = {}) {
  const rows: any[] = [];
  const saved = { ...scope, original_recording_sha256: '' };
  const archive = {
    bulkCreate: vi.fn(async (incoming: any[]) => {
      if (options.failArchive) throw new Error('storage failed');
      rows.push(...incoming);
    }),
    create: vi.fn(async (row: any) => { rows.push(row); }),
    filter: vi.fn(async (query: any, sort: string, limit: number) => {
      const filtered = rows.filter(r => Object.entries(query).every(([k,v]) => r[k] === v))
        .sort((a,b) => sort.startsWith('-')
          ? (b.part_index ?? 0) - (a.part_index ?? 0)
          : (a.part_index ?? 0) - (b.part_index ?? 0));
      return filtered.slice(0, limit);
    }),
    deleteMany: vi.fn(async () => ({})),
  };
  const workoutStore = {
    get: vi.fn(async () => ({ ...saved, athlete_id: options.foreign ? 'someone-else' : saved.athlete_id })),
    update: vi.fn(async (_id: string, patch: any) => {
      if (!options.missingLink) Object.assign(saved, patch);
    }),
  };
  return { archive, workoutStore };
}
const run = (deps: any, sampleCount: number, bytes: Uint8Array | null = fitBytes(), format = 'fit') =>
  archiveLongImportedRecording(deps, {
    session: scope, ownerUserId: 'owner-1', format, bytes, sampleCount,
  });
describe('automatic original-recording archiving at the 3600-sample boundary', () => {
  it.each([600, 3600])('keeps a %i-sample stream inline without archive writes', async count => {
    const db = archiveFixture();
    expect((await run(db, count)).state).toBe('not_required');
    expect(db.archive.bulkCreate).not.toHaveBeenCalled();
  });
  it.each([3601, 7201, 28800])('archives and reads back %i samples before publishing the session link', async samples => {
    const db = archiveFixture();
    const response = await run(db, samples);
    expect(response.state).toBe('verified');
    expect(response.original_recording_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(db.workoutStore.update).toHaveBeenCalledTimes(1);
    expect((await db.workoutStore.get()).original_recording_sha256).toBe(response.original_recording_sha256);
  });
  it('does not claim a complete recording when original is larger than the verified archive limit', async () => {
    const db = archiveFixture();
    const response = await run(db, 7201, new Uint8Array(2 * 1024 * 1024 + 1));
    expect(response).toMatchObject({ state: 'unavailable', reason: 'original_file_exceeds_private_archive_limit' });
    expect(db.archive.bulkCreate).not.toHaveBeenCalled();
  });
  it('fails closed on archive write errors', async () => {
    const db = archiveFixture({ failArchive: true });
    expect((await run(db, 3601)).state).toBe('unavailable');
    expect(db.workoutStore.update).not.toHaveBeenCalled();
  });
  it('fails closed if the session pointer cannot be verified after write', async () => {
    const db = archiveFixture({ missingLink: true });
    expect((await run(db, 7201)).reason).toBe('workout_archive_link_not_verified');
  });
  it('reuses a durable original after the session link fails', async () => {
    const options = { missingLink: true };
    const db = archiveFixture(options);
    expect((await run(db, 7201)).reason).toBe('workout_archive_link_not_verified');
    options.missingLink = false;
    expect((await run(db, 7201)).state).toBe('verified');
    expect(db.archive.create).toHaveBeenCalledOnce();
    expect(db.archive.bulkCreate).toHaveBeenCalledOnce();
    expect(db.workoutStore.update).toHaveBeenCalledTimes(2);
  });
  it('leaves the published original alone when the replay contains different bytes', async () => {
    const db = archiveFixture();
    expect((await run(db, 3601)).state).toBe('verified');
    const different = fitBytes();
    different[1] = 1;
    expect((await run(db, 3601, different)).state).toBe('unavailable');
    expect(db.archive.create).toHaveBeenCalledOnce();
    expect(db.workoutStore.update).toHaveBeenCalledOnce();
  });
  it('refuses to link an archive when the saved workout changes ownership', async () => {
    const db = archiveFixture({ foreign: true });
    expect((await run(db, 7201)).reason).toBe('workout_changed_before_publication');
    expect(db.archive.bulkCreate).not.toHaveBeenCalled();
    expect(db.workoutStore.update).not.toHaveBeenCalled();
  });
  it('rejects invalid TCX content instead of publishing a hash', async () => {
    const db = archiveFixture();
    expect((await run(db, 3601, new TextEncoder().encode('<not-TCX/>'), 'tcx')).state).toBe('unavailable');
    expect(db.archive.bulkCreate).not.toHaveBeenCalled();
  });
  it('does not accept recordings beyond the maximum supported sample budget', async () => {
    const db = archiveFixture();
    expect((await run(db, 28801)).reason).toBe('sample_count_unsupported');
  });
});
