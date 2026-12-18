import { describe, it, expect } from 'vitest';
import { ingestRecovery, coversIncoming } from '../../base44/shared/recoveryIngest.ts';

// Minimal in-memory stand-in for the two entities ingestRecovery touches.
function fakeBase44() {
  const metrics: any[] = [];
  const events = new Set<string>();
  let seq = 1;
  const client = {
    asServiceRole: {
      entities: {
        DailyMetrics: {
          filter: async (query: any) =>
            metrics.filter((m) => m.athlete_id === query.athlete_id && (!query.date || m.date === query.date)),
          create: async (data: any) => {
            const record = { id: `dm_${seq++}`, ...data };
            metrics.push(record);
            return record;
          },
          update: async (id: string, data: any) => {
            const record = metrics.find((m) => m.id === id);
            Object.assign(record, data);
            return record;
          },
        },
        WebhookEvent: {
          filter: async (query: any) => (events.has(query.event_id) ? [{ event_id: query.event_id }] : []),
          create: async (data: any) => {
            events.add(data.event_id);
            return data;
          },
        },
      },
    },
    metrics,
    events,
  };
  return client;
}

describe('recovery ingestion idempotency', () => {
  it('still writes a signal that arrives after the first sync for the same day', async () => {
    const base44: any = fakeBase44();

    // A first sync that only carried resting heart rate.
    const first = await ingestRecovery(
      base44, 'athlete_1', { date: '2026-12-09', resting_hr: 52 }, 'coros', [],
    );
    expect(first.skipped).toBe(false);
    expect(base44.metrics).toHaveLength(1);
    expect(base44.metrics[0]).toMatchObject({ date: '2026-12-09', resting_hr: 52 });

    // The next sync brings HRV and sleep for the same date: it must not be treated as a
    // duplicate just because the day already has a recovery event.
    const second = await ingestRecovery(
      base44, 'athlete_1', { date: '2026-12-09', hrv: 62, sleep_duration_hours: 7.53 }, 'coros', [],
    );
    expect(second.skipped).toBe(false);
    expect(base44.metrics).toHaveLength(1);
    expect(base44.metrics[0]).toMatchObject({
      resting_hr: 52,
      hrv: 62,
      sleep_duration_hours: 7.53,
    });
  });

  it('skips a repeat that carries nothing new, so repeat syncs never duplicate', async () => {
    const base44: any = fakeBase44();
    await ingestRecovery(base44, 'athlete_1', { date: '2026-12-09', hrv: 62, resting_hr: 52 }, 'coros', []);

    const repeat = await ingestRecovery(
      base44, 'athlete_1', { date: '2026-12-09', hrv: 62, resting_hr: 52 }, 'coros', [],
    );
    expect(repeat.skipped).toBe(true);
    expect(base44.metrics).toHaveLength(1);
    expect(base44.events.size).toBe(1);
  });

  it('keeps a genuine zero distinct from a missing reading', async () => {
    const base44: any = fakeBase44();
    await ingestRecovery(base44, 'athlete_1', { date: '2026-12-09', sleep_duration_hours: 0 }, 'coros', []);
    expect(base44.metrics[0].sleep_duration_hours).toBe(0);
    expect(base44.metrics[0].hrv).toBeUndefined();

    // A payload that says nothing about sleep does not overwrite the recorded zero.
    await ingestRecovery(base44, 'athlete_1', { date: '2026-12-09', hrv: 62 }, 'coros', []);
    expect(base44.metrics[0]).toMatchObject({ sleep_duration_hours: 0, hrv: 62 });
  });
});

describe('coversIncoming', () => {
  it('requires the stored day to hold every signal the payload carries', () => {
    expect(coversIncoming({ resting_hr: 52 }, { date: 'd', resting_hr: 52 })).toBe(true);
    expect(coversIncoming({ resting_hr: 52 }, { date: 'd', hrv: 62 })).toBe(false);
    expect(coversIncoming({ hrv: 0 }, { date: 'd', hrv: 0 })).toBe(true);
    expect(coversIncoming(null, { date: 'd' })).toBe(false);
  });
});