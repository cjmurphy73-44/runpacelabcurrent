import { describe, expect, it } from 'vitest';
import { DEVICE_STATE, deviceConnectionState, lastSyncLabel } from '../deviceConnectionState';

// Sprint 0 regression: every device surface derives its wording from this one
// contract, so these cases are the whole "is my device connected" truth table.
describe('device connection contract', () => {
  it('treats a failed check as unknown, never as a disconnection', () => {
    const failed = deviceConnectionState({ failed: true });
    expect(failed.state).toBe(DEVICE_STATE.UNKNOWN);
    expect(failed.sentence).not.toMatch(/not connected/i);

    expect(deviceConnectionState({ status: null }).state).toBe(DEVICE_STATE.UNKNOWN);
    expect(deviceConnectionState({ status: { unknown: true } }).state).toBe(DEVICE_STATE.UNKNOWN);
  });

  it('reports a disconnection only when the provider actually says so', () => {
    expect(deviceConnectionState({ status: { connected: false, needs_reconnect: false } }).state)
      .toBe(DEVICE_STATE.NOT_CONNECTED);
  });

  it('puts an expired authorization ahead of any other reading', () => {
    const state = deviceConnectionState({ status: { connected: false, needs_reconnect: true } });
    expect(state.state).toBe(DEVICE_STATE.NEEDS_ATTENTION);
    expect(state.sentence).toMatch(/reconnect/i);
  });

  it('uses one absolute last-sync wording and waits when nothing has synced', () => {
    const synced = deviceConnectionState({
      status: { connected: true, needs_reconnect: false, last_sync_at: '2026-12-01T06:54:00Z' },
    });
    expect(synced.state).toBe(DEVICE_STATE.CONNECTED);
    expect(synced.sentence).toBe(`Last sync ${lastSyncLabel('2026-12-01T06:54:00Z')}`);

    expect(deviceConnectionState({ status: { connected: true, last_sync_at: null } }).sentence)
      .toBe('Connected, waiting for the first sync');
    expect(deviceConnectionState({ status: { connected: true, last_sync_at: 'not-a-date' } }).sentence)
      .toBe('Connected, waiting for the first sync');
  });

  it('reports checking while the first call is still in flight', () => {
    expect(deviceConnectionState({ checking: true }).state).toBe(DEVICE_STATE.CHECKING);
  });

  it('refuses to invent a timestamp it cannot parse', () => {
    expect(lastSyncLabel('not-a-date')).toBeNull();
    expect(lastSyncLabel(null)).toBeNull();
    expect(lastSyncLabel('')).toBeNull();
  });
});