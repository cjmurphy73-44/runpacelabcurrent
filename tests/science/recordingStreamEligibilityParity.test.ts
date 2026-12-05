import { describe, expect, it } from 'vitest';
import { isUsableTelemetry, inlineWorkoutStream, MAX_STREAM_SAMPLES } from '../../base44/shared/streamValidity';
import { hasVerifiedStreams } from '../../src/lib/streamValidity';

const stream = (count: number, channels: 'hr' | 'power' | 'none' = 'hr') =>
  Array.from({ length: count }, (_, time) => ({
    time,
    ...(channels === 'hr' ? { heart_rate: 130 + time % 20 } : {}),
    ...(channels === 'power' ? { power: time % 5 === 0 ? 0 : 210 } : {}),
  }));
const backend = (samples: ReturnType<typeof stream>, duration: number) =>
  isUsableTelemetry(samples, duration);
const frontend = (samples: ReturnType<typeof stream>, duration: number) =>
  hasVerifiedStreams({ streams: samples, duration_seconds: duration });
describe('mainline backend/frontend stream eligibility parity', () => {
  it('rejects a 3600-point inline prefix of a longer 4300-second recording on both surfaces', () => {
    const samples = stream(3600);
    expect(backend(samples, 4300)).toBe(false);
    expect(frontend(samples, 4300)).toBe(false);
  });
  it('accepts a complete 3600-sample recording with a matching session span', () => {
    const samples = stream(3600);
    expect(backend(samples, 3600)).toBe(true);
    expect(frontend(samples, 3600)).toBe(true);
  });
  it('rejects an exact-cap stream if its session duration extends beyond the allowed five seconds', () => {
    const samples = stream(3600);
    expect(backend(samples, 3605)).toBe(false);
    expect(frontend(samples, 3605)).toBe(false);
  });
  it('keeps 3601+ samples out of the inline cache rather than silently saving 3600', () => {
    const samples = stream(3601);
    expect(MAX_STREAM_SAMPLES).toBe(3600);
    expect(inlineWorkoutStream(samples)).toBeUndefined();
    expect(samples).toHaveLength(3601);
  });
  it('rejects timestamp gaps, missing physiology and duplicate timestamps', () => {
    const gaps = stream(60).map((p, time) => ({ ...p, time: time * 6 }));
    expect(backend(gaps, 360)).toBe(false);
    expect(frontend(gaps, 360)).toBe(false);
    const absent = stream(61, 'none');
    expect(backend(absent, 61)).toBe(false);
    expect(frontend(absent, 61)).toBe(false);
    const duplicate = stream(65);
    duplicate[3].time = duplicate[2].time;
    expect(backend(duplicate, 65)).toBe(false);
    expect(frontend(duplicate, 65)).toBe(false);
  });
  it('supports valid power-only recordings without requiring HR', () => {
    const samples = stream(90, 'power');
    expect(backend(samples, 90)).toBe(true);
    expect(frontend(samples, 90)).toBe(true);
  });
});