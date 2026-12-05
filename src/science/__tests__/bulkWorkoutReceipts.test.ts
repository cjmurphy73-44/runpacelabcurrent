import { describe, expect, it } from 'vitest';
import { writeBulkWorkoutReceipts } from '../../../base44/shared/bulkWorkoutReceipts';

const athlete = 'athlete-1';
const summary = { date: '2026-12-01', sport: 'running', duration_minutes: 85, distance_km: 14 };
const recorded = { ...summary, sport: 'cycling', streams: [{ time: 0 }] };
const candidates = [{ session: summary, fileName: 'long.fit' }, { session: recorded, fileName: 'ride.fit' }];
const ack = (session: typeof summary, id: string, athleteId = athlete) =>
  ({ ...session, id, athlete_id: athleteId, streams: undefined });

describe('bulk workout receipts', () => {
  it('uses the write payload to distinguish summary and recording when the response omits streams', async () => {
    const result = await writeBulkWorkoutReceipts(candidates, athlete, async () =>
      ({ data: [ack(recorded, 'ride'), ack(summary, 'run')] }));
    expect(result.uncertain).toEqual([]);
    expect(result.saved).toMatchObject([
      { id: 'run', summary_only: true }, { id: 'ride', summary_only: false },
    ]);
  });

  it('preserves confirmed rows and names the unconfirmed file in a short response', async () => {
    const result = await writeBulkWorkoutReceipts(candidates, athlete, async () => [ack(recorded, 'ride')]);
    expect(result.saved).toMatchObject([{ id: 'ride' }]);
    expect(result.uncertain).toMatchObject([{ file_name: 'long.fit', error: expect.stringMatching(/Check Workouts/) }]);
  });

  it.each([
    [ack(summary, 'same'), ack(recorded, 'same')],
    [ack(summary, 'foreign', 'other')],
    [{ id: 'unmatched', athlete_id: athlete }],
  ])('does not confirm ambiguous or foreign acknowledgements', async (...rows) => {
    const result = await writeBulkWorkoutReceipts(candidates, athlete, async () => rows);
    expect(result.saved).toEqual([]);
    expect(result.uncertain).toHaveLength(2);
  });

  it('reports interrupted writes as uncertain and does not retry them', async () => {
    let calls = 0;
    const result = await writeBulkWorkoutReceipts(candidates, athlete, async () => {
      calls++;
      throw new Error('response interrupted');
    });
    expect(calls).toBe(1);
    expect(result.uncertain).toHaveLength(2);
  });
});
