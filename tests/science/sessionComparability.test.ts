import { describe, it, expect } from 'vitest';
import {
  assessComparability,
  classifyDomain,
  summariseComparability,
  thresholdHrOf,
} from '../../base44/shared/sessionComparability.ts';

const EASY_ZONES = [1800, 900, 200, 100, 0];
const THRESHOLD_ZONES = [400, 1000, 1200, 200, 200];
const INTERVAL_ZONES = [200, 400, 300, 1200, 900];

function session(overrides: any = {}) {
  return {
    sport: 'running',
    date: '2026-12-01',
    duration_minutes: 60,
    distance_km: 10,
    avg_hr: 150,
    max_hr: 185,
    load_source: 'stream',
    load_coverage_pct: 95,
    zone_seconds: EASY_ZONES,
    zone_method: 'stream',
    ...overrides,
  };
}

describe('Session comparability: intensity domain', () => {
  it('classifies a steady aerobic session from measured zones', () => {
    const domain = classifyDomain(session());
    expect(domain.domain).toBe('easy');
    expect(domain.confidence).toBe('measured');
  });

  it('separates threshold work from interval work', () => {
    expect(classifyDomain(session({ zone_seconds: THRESHOLD_ZONES })).domain).toBe('threshold');
    expect(classifyDomain(session({ zone_seconds: INTERVAL_ZONES })).domain).toBe('interval');
  });

  it('calls a long steady session its own domain', () => {
    expect(classifyDomain(session({ duration_minutes: 110 })).domain).toBe('long');
  });

  it('marks a zone average as estimated rather than measured', () => {
    const domain = classifyDomain(session({ zone_method: 'average' }));
    expect(domain.confidence).toBe('estimated');
  });

  it('falls back to a heart-rate ratio against threshold, and says so', () => {
    const withoutZones = session({ zone_seconds: undefined, zone_method: undefined });
    expect(classifyDomain(withoutZones, { thresholdHr: 170 }).domain).toBe('easy');
    expect(classifyDomain({ ...withoutZones, avg_hr: 158 }, { thresholdHr: 170 }).domain).toBe('threshold');
    expect(classifyDomain({ ...withoutZones, avg_hr: 175 }, { thresholdHr: 170 }).domain).toBe('interval');
    expect(classifyDomain(withoutZones, { thresholdHr: 170 }).confidence).toBe('estimated');
  });

  it('returns unknown rather than guessing when there is nothing to classify from', () => {
    const domain = classifyDomain(session({ zone_seconds: undefined, zone_method: undefined }));
    expect(domain.domain).toBe('unknown');
    expect(domain.confidence).toBe('unknown');
  });

  it('derives threshold heart rate from maximum when no threshold is set', () => {
    expect(thresholdHrOf({ lactate_threshold_hr: 168, max_heart_rate: 200 })).toBe(168);
    expect(thresholdHrOf({ max_heart_rate: 200 })).toBe(170);
    expect(thresholdHrOf({})).toBeNull();
  });
});

describe('Session comparability: eligibility', () => {
  it('accepts a clean stream session and bounds reported HR coverage', () => {
    const reading = assessComparability(session());
    expect(reading.comparable).toBe(true);
    expect(reading.reasons).toEqual([]);
    expect(reading.tier).toBe('stream');
    expect(assessComparability(session({ load_coverage_pct: 100 })).tier).toBe('stream');
    expect(assessComparability(session({ load_coverage_pct: 100.1 })).tier).toBe('summary');
    expect(assessComparability(session({ load_coverage_pct: -1 })).tier).toBe('summary');
  });

  it('names each reason a session cannot be compared', () => {
    expect(assessComparability(session({ avg_hr: undefined })).reasons).toContain('no_reliable_heart_rate');
    expect(assessComparability(session({ duration_minutes: 10 })).reasons).toContain('too_short');
    expect(assessComparability(session({ sport: 'cycling', avg_power: undefined })).reasons).toContain('no_power');
    expect(assessComparability(session({ distance_km: undefined })).reasons).toContain('no_distance');
    expect(assessComparability(session({ aerobic_decoupling: 14 })).reasons).toContain('unstable_effort');
    expect(assessComparability(session({ temperature_c: 33 })).reasons).toContain('environment_extreme');
    expect(assessComparability(session({ avg_hr: 190, max_hr: 180 })).reasons).toContain('implausible_heart_rate');
    expect(assessComparability(session({ sport: 'strength' })).reasons).toContain('unsupported_sport');
  });

  it('treats an unclassifiable session as a note, not an exclusion', () => {
    const reading = assessComparability(session({ zone_seconds: undefined, zone_method: undefined }));
    expect(reading.comparable).toBe(true);
    expect(reading.notes.join(' ')).toMatch(/intensity could not be classified/i);
  });

  it('reports environment and terrain without discarding the session', () => {
    const reading = assessComparability(session({ temperature_c: 12, humidity_pct: 60, sport: 'trail_running' }));
    expect(reading.comparable).toBe(true);
    expect(reading.environment.flagged).toBe(false);
    expect(reading.notes.join(' ')).toMatch(/elevation gain is not recorded/i);
  });
});

describe('Session comparability: audit', () => {
  it('counts each excluded session once, under its first reason, so the totals add up', () => {
    const readings = [
      assessComparability(session()),
      assessComparability(session({ zone_seconds: INTERVAL_ZONES })),
      assessComparability(session({ avg_hr: undefined })),
    ];
    const audit = summariseComparability(readings);
    expect(audit.assessed).toBe(3);
    expect(audit.comparable).toBe(2);
    expect(audit.excluded).toBe(1);
    expect(audit.by_reason.no_reliable_heart_rate).toBe(1);
    // The domain is classified whether or not the session is eligible, so the
    // excluded session still counts in the intensity split.
    expect(audit.by_domain.easy).toBe(2);
    expect(audit.by_domain.interval).toBe(1);
    expect(audit.elevation_recorded).toBe(false);
    expect(audit.note).toMatch(/heart-rate load coverage only/i);
    expect(audit.note).toMatch(/pace and power channel completeness are not independently verified/i);
  });

  it('says there is nothing to compare when the window is empty', () => {
    const audit = summariseComparability([]);
    expect(audit.assessed).toBe(0);
    expect(audit.note).toMatch(/nothing to compare/i);
  });
});