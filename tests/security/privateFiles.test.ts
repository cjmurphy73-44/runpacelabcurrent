import { describe, expect, it } from 'vitest';
import { bindAthleteUpload, isPrivateFileUri, uploadBindingDecision } from '../../base44/shared/privateFiles';

/** Minimal in-memory stand-in for the AthleteUpload entity. */
function uploads(seed: any[] = []) {
  const rows = [...seed];
  return {
    rows,
    asServiceRole: {
      entities: {
        AthleteUpload: {
          async filter(query: any) {
            return rows.filter((r) => r.file_uri === query.file_uri);
          },
          async create(data: any) {
            rows.push(data);
            return data;
          },
        },
      },
    },
  };
}

describe('private upload references', () => {
  it('separates private storage references from public URLs', () => {
    expect(isPrivateFileUri('private/athlete/2026/run.fit')).toBe(true);
    expect(isPrivateFileUri('https://media.example.com/run.fit')).toBe(false);
    expect(isPrivateFileUri('http://media.example.com/run.fit')).toBe(false);
    expect(isPrivateFileUri('')).toBe(false);
    expect(isPrivateFileUri(null)).toBe(false);
  });
});

describe('upload binding rules', () => {
  it('binds an unclaimed reference, allows its owner, and rejects everyone else', () => {
    expect(uploadBindingDecision([], 'athlete-1')).toBe('bind');
    expect(uploadBindingDecision([{ athlete_id: 'athlete-1' }], 'athlete-1')).toBe('allow');
    expect(uploadBindingDecision([{ athlete_id: 'athlete-2' }], 'athlete-1')).toBe('reject');
  });
});

describe('bindAthleteUpload', () => {
  it('binds a private upload to the first athlete that presents it', async () => {
    const base44 = uploads();
    const first = await bindAthleteUpload(base44, {
      athleteId: 'athlete-1',
      fileUri: 'private/recovery-1.png',
      kind: 'recovery_screenshot',
      userId: 'user-1',
    });
    expect(first.ok).toBe(true);
    expect(base44.rows).toHaveLength(1);
    expect(base44.rows[0]).toMatchObject({
      athlete_id: 'athlete-1',
      file_uri: 'private/recovery-1.png',
      kind: 'recovery_screenshot',
      uploaded_by_user_id: 'user-1',
    });
  });

  it('lets the owning athlete reuse the same reference without duplicating it', async () => {
    const base44 = uploads([{ athlete_id: 'athlete-1', file_uri: 'private/run.fit', kind: 'workout_file' }]);
    const result = await bindAthleteUpload(base44, {
      athleteId: 'athlete-1', fileUri: 'private/run.fit', kind: 'workout_file',
    });
    expect(result.ok).toBe(true);
    expect(base44.rows).toHaveLength(1);
  });

  it('refuses another athlete presenting someone else upload reference', async () => {
    const base44 = uploads([{ athlete_id: 'athlete-1', file_uri: 'private/run.fit', kind: 'workout_file' }]);
    const result = await bindAthleteUpload(base44, {
      athleteId: 'athlete-2', fileUri: 'private/run.fit', kind: 'workout_file',
    });
    expect(result.ok).toBe(false);
    expect(base44.rows).toHaveLength(1);
  });

  it('refuses a public URL where a private reference is required', async () => {
    const base44 = uploads();
    const result = await bindAthleteUpload(base44, {
      athleteId: 'athlete-1', fileUri: 'https://elsewhere.example.com/run.fit', kind: 'workout_file',
    });
    expect(result.ok).toBe(false);
    expect(base44.rows).toHaveLength(0);
  });
});