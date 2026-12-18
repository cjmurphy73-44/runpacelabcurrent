import { describe, expect, it } from 'vitest';
import {
  MIN_RESPONSE_SESSIONS,
  buildResponseBlock,
  performanceIndex,
  plannedLoadUnits,
  simulatePlan,
  tCritical,
  zoneFactor,
} from '../../base44/shared/individualResponse.ts';
import { addDays } from '../../base44/shared/weeklySynthesis.ts';

const AS_OF = '2026-12-09';

function lcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function gauss(rand: () => number) {
  const u = Math.max(rand(), 1e-9);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * A synthetic athlete with a known response. The performance index is generated
 * from a chosen slope on fitness and form, so the fit has a right answer.
 */
function syntheticAthlete({
  sessions = 60,
  every = 2,
  baseEf = 0.0185,
  response = 0.004,
  tsbEffect = 0,
  noise = 0.012,
  ctlStart = 30,
  ctlStep = 0.5,
  wave = 7,
  seed = 7,
  sport = 'running',
  asOf = AS_OF,
}: any = {}) {
  const rand = lcg(seed);
  const rows: any[] = [];
  const metrics: any[] = [];
  const firstDate = addDays(asOf, -(sessions - 1) * every);
  for (let index = 0; index < sessions; index += 1) {
    const date = addDays(firstDate, index * every);
    // Fitness moves in waves, not a straight line: a real CTL responds to training
    // blocks and rest, and a monotonic ramp would make a time trend indistinguishable
    // from a load response.
    const ctl = ctlStart + index * ctlStep + wave * Math.sin(index / 4) + wave * 0.55 * Math.sin(index / 1.7);
    const tsb = -6 + (index % 5) * 2 - 4;
    const atl = ctl - tsb;
    const ef = Math.exp(Math.log(baseEf) + response * ctl + tsbEffect * tsb + noise * gauss(rand));
    const hr = 150;
    const minutes = 60;
    const speed = ef * hr;
    rows.push({
      id: `w${index}`,
      athlete_id: 'athleteA',
      date,
      sport,
      duration_minutes: minutes,
      distance_km: (speed * minutes * 60) / 1000,
      avg_hr: hr,
      avg_power: sport === 'cycling' ? 220 : undefined,
      load_source: 'stream',
      load_coverage_pct: 95,
      session_trimp: 100,
    });
    metrics.push({
      athlete_id: 'athleteA',
      date,
      readiness_score: 65,
      calculated_ctl: ctl,
      calculated_atl: atl,
      calculated_tsb: tsb,
    });
  }
  return { sessions: rows, metrics };
}

function blockFor(fixture: { sessions: any[]; metrics: any[] }) {
  return buildResponseBlock({
    athleteId: 'athleteA',
    asOf: AS_OF,
    sessions: fixture.sessions,
    metrics: fixture.metrics,
  });
}

describe('Individual response: performance index', () => {
  it('reads speed per heartbeat for running and rejects a session without heart rate', () => {
    const index = performanceIndex({ sport: 'running', duration_minutes: 60, distance_km: 10, avg_hr: 150 });
    expect(index?.sport).toBe('running');
    expect(index?.value).toBeCloseTo(10 / 3.6 / 150, 6);
    expect(performanceIndex({ sport: 'running', duration_minutes: 60, distance_km: 10 })).toBeNull();
  });

  it('reads power per heartbeat for cycling and speed per heartbeat for swimming', () => {
    expect(performanceIndex({ sport: 'cycling', duration_minutes: 60, avg_hr: 150, avg_power: 220 })).toBeNull();
    expect(performanceIndex({ sport: 'cycling', duration_minutes: 60, avg_hr: 150, avg_power: 220, power_coverage_pct: 79.9, load_source: 'stream', load_coverage_pct: 96 })).toBeNull();
    expect(performanceIndex({ sport: 'cycling', duration_minutes: 60, avg_hr: 150, avg_power: 220, power_coverage_pct: 100.1, load_source: 'stream', load_coverage_pct: 96 })).toBeNull();
    const cycling = performanceIndex({ sport: 'cycling', duration_minutes: 60, avg_hr: 150, avg_power: 220, power_coverage_pct: 95, load_source: 'stream', load_coverage_pct: 96 });
    expect(cycling?.unit).toBe('W per bpm');
    expect(cycling?.value).toBeCloseTo(220 / 150, 6);
    const swimming = performanceIndex({ sport: 'swimming', duration_minutes: 40, distance_km: 2, avg_hr: 150 });
    expect(swimming?.sport).toBe('swimming');
    expect(swimming?.value).toBeGreaterThan(0);
  });

  it('does not invent a performance index for a sport without a comparable metric', () => {
    expect(performanceIndex({ sport: 'walking', duration_minutes: 60, distance_km: 5, avg_hr: 120 })).toBeNull();
    expect(performanceIndex({ sport: 'running', duration_minutes: 5, distance_km: 1, avg_hr: 150 })).toBeNull();
  });
});

describe('Individual response: calibration', () => {
  it('calibrates a real response and reports a slope with an interval that excludes zero', () => {
    const block = blockFor(syntheticAthlete());
    const model = block.models[0];
    expect(block.status).toBe('authoritative');
    expect(model.status).toBe('authoritative');
    expect(model.sessions).toBe(60);
    expect(model.coefficients.ctl_pct_per_10).toBeGreaterThan(2);
    expect(model.coefficients.ctl_ci_pct_per_10[0]).toBeGreaterThan(0);
    expect(model.validation.beats_baseline).toBe(true);
    expect(model.validation.improvement_pct).toBeGreaterThan(10);
    expect(model.gate.passed).toBe(true);
  });

  it('keeps a flat athlete provisional instead of claiming a response', () => {
    const block = blockFor(syntheticAthlete({ response: 0, noise: 0.05, seed: 11 }));
    expect(block.status).not.toBe('authoritative');
    expect(block.models[0].gate.passed).toBe(false);
    expect(block.models[0].gate.reasons.length).toBeGreaterThan(0);
  });

  it('refuses a fit when there are too few comparable sessions', () => {
    const block = blockFor(syntheticAthlete({ sessions: 6, seed: 3 }));
    expect(block.status).toBe('insufficient');
    expect(block.models[0].gate.reasons).toContain('sessions_below_minimum');
    expect(block.forecast.available).toBe(false);
  });

  it('refuses a slope when the fitness range is too narrow to identify one', () => {
    const block = blockFor(syntheticAthlete({ ctlStep: 0, wave: 0, seed: 5 }));
    expect(block.models[0].gate.reasons).toContain('ctl_range_too_narrow');
    expect(block.status).not.toBe('authoritative');
  });

  it('separates fatigue from fitness when form explains the performance', () => {
    const block = blockFor(syntheticAthlete({ response: 0, tsbEffect: 0.012, noise: 0.008, seed: 13 }));
    const model = block.models[0];
    expect(model.fatigue_term).toBe(true);
    expect(model.coefficients.tsb_pct_per_10).toBeGreaterThan(8);
  });

  it('names what would earn authority instead of implying it already has it', () => {
    const block = blockFor(syntheticAthlete({ response: 0, noise: 0.05, seed: 11 }));
    expect(block.evidence_gaps.join(' ')).toMatch(/provisional|does not yet beat|not used/i);
  });
});

describe('Individual response: evidence discipline', () => {
  it('counts a session without a modelled fitness value instead of interpolating it', () => {
    const fixture = syntheticAthlete({ sessions: 30, seed: 17 });
    const lastDate = fixture.sessions[fixture.sessions.length - 1].date;
    const orphanDate = addDays(lastDate, 3);
    fixture.sessions.push({
      ...fixture.sessions[0],
      id: 'orphan',
      date: orphanDate,
      distance_km: 12,
    });
    const block = buildResponseBlock({
      athleteId: 'athleteA',
      asOf: addDays(lastDate, 10),
      sessions: fixture.sessions,
      metrics: fixture.metrics,
    });
    expect(block.window.excluded.no_modelled_state).toBeGreaterThanOrEqual(1);
    expect(block.window.sessions_used).toBeLessThan(fixture.sessions.length);
  });

  it('excludes a session recorded on a day with a severe readiness drop', () => {
    const fixture = syntheticAthlete({ sessions: 30, seed: 19 });
    fixture.metrics[10] = { ...fixture.metrics[10], readiness_score: 12 };
    const block = buildResponseBlock({
      athleteId: 'athleteA',
      asOf: AS_OF,
      sessions: fixture.sessions,
      metrics: fixture.metrics,
    });
    expect(block.window.excluded.low_readiness).toBe(1);
  });

  it('reports how much of the fit rests on verified streams', () => {
    const fixture = syntheticAthlete({ sessions: 40, seed: 23 });
    fixture.sessions[3] = { ...fixture.sessions[3], load_source: 'summary', load_coverage_pct: 0 };
    const block = buildResponseBlock({
      athleteId: 'athleteA',
      asOf: AS_OF,
      sessions: fixture.sessions,
      metrics: fixture.metrics,
    });
    expect(block.models[0].stream_share_pct).toBeGreaterThan(0);
    expect(block.models[0].stream_share_pct).toBeLessThan(100);
  });
});

describe('Individual response: anomalies', () => {
  it('flags a session that departs from the established pattern, without calling it a problem', () => {
    const fixture = syntheticAthlete({ sessions: 50, seed: 29 });
    const last = fixture.sessions[fixture.sessions.length - 1];
    fixture.sessions[fixture.sessions.length - 1] = { ...last, distance_km: last.distance_km * 1.25 };
    const block = blockFor(fixture);
    const item = block.anomalies.items.find((entry: any) => entry.kind === 'session');
    expect(item).toBeTruthy();
    expect(item.direction).toBe('above');
    expect(block.anomalies.note).toMatch(/not a problem by itself/i);
  });

  it('stays quiet when there is no fitted model to compare against', () => {
    const block = blockFor(syntheticAthlete({ sessions: 5, seed: 31 }));
    expect(block.anomalies.available).toBe(false);
    expect(block.anomalies.items).toEqual([]);
  });
});

describe('Individual response: forecast and simulation', () => {
  it('forecasts a scenario with an interval rather than a point', () => {
    const block = blockFor(syntheticAthlete());
    expect(block.forecast.available).toBe(true);
    expect(block.forecast.authority).toBe('authoritative');
    const scenario = block.forecast.scenarios[0];
    expect(scenario.change_pct).toBeGreaterThan(0);
    expect(scenario.interval_pct[0]).toBeLessThan(scenario.interval_pct[1]);
    expect(scenario.horizon_days).toBeGreaterThan(0);
  });

  it('does not forecast from a model that has no authority', () => {
    const block = blockFor(syntheticAthlete({ response: 0, noise: 0.05, seed: 11 }));
    expect(block.forecast.authority).not.toBe('authoritative');
  });

  it('simulates the plan as written and the proposed change, and the reduction lowers load', () => {
    const plan = Array.from({ length: 8 }, (_, index) => ({
      id: `p${index}`,
      date: addDays(AS_OF, 2 + index * 3),
      sport: 'running',
      prescribed_duration_minutes: 90,
      prescribed_intensity_zone: 'Z3',
      status: 'pending',
    }));
    const simulation = simulatePlan({
      today: AS_OF,
      planSessions: plan,
      proposal: {
        proposals: [
          { original: { date: plan[0].date, sport: 'running' }, proposed: { duration_minutes: 30, intensity_zone: 'Z2' } },
        ],
      },
      startCtl: 50,
      startAtl: 45,
    });
    expect(simulation.available).toBe(true);
    expect(simulation.changes_applied).toBe(1);
    expect(simulation.delta.total_load).toBeLessThan(0);
    expect(simulation.proposed.peak_atl).toBeLessThan(simulation.current.peak_atl);
    expect(simulation.proposed.end_ctl).toBeLessThan(simulation.current.end_ctl);
  });

  it('says why a simulation cannot run instead of showing an empty comparison', () => {
    const simulation = simulatePlan({ today: AS_OF, planSessions: [], startCtl: 50, startAtl: 45 });
    expect(simulation.available).toBe(false);
    expect(simulation.reason).toBe('no_upcoming_sessions');
  });

  it('converts a prescribed session into planning units', () => {
    expect(zoneFactor('Z3')).toBe(1.3);
    expect(zoneFactor('threshold')).toBe(1.7);
    expect(plannedLoadUnits({ prescribed_duration_minutes: 60, prescribed_intensity_zone: 'Z3' })).toBeCloseTo(78, 6);
    expect(plannedLoadUnits({ prescribed_intensity_zone: 'Z3' })).toBeNull();
  });

  it('uses a t critical value that widens as the sample shrinks', () => {
    expect(tCritical(10, 0.9)).toBeGreaterThan(tCritical(30, 0.9));
    expect(tCritical(10, 0.8)).toBeLessThan(tCritical(10, 0.9));
  });
});

describe('Individual response: sample requirements', () => {
  it('needs at least twelve comparable sessions before a personal fit exists', () => {
    expect(MIN_RESPONSE_SESSIONS).toBe(12);
    const block = blockFor(syntheticAthlete({ sessions: 11, seed: 37 }));
    expect(block.status).toBe('insufficient');
  });
});

describe('Individual response: signal quality', () => {
  const EASY = [1800, 900, 200, 100, 0];
  const INTERVAL = [200, 400, 300, 1200, 900];

  it('fits a sport model on one intensity domain and reports the others separately', () => {
    const fixture = syntheticAthlete({ sessions: 40, seed: 41 });
    fixture.sessions = fixture.sessions.map((session, index) => ({
      ...session,
      zone_seconds: index % 2 === 0 ? EASY : INTERVAL,
      zone_method: 'stream',
    }));
    const block = blockFor(fixture);
    const running = block.models.find((model: any) => model.sport === 'running');
    expect(running.basis_domain).toBe('easy');
    expect(running.sessions).toBe(20);
    expect(block.domains.some((entry: any) => entry.domain === 'easy')).toBe(true);
    expect(block.domains.some((entry: any) => entry.domain === 'interval')).toBe(true);
    expect(block.comparability.assessed).toBe(40);
  });

  it('compares candidate models and keeps exactly one adopted model', () => {
    const block = blockFor(syntheticAthlete({ sessions: 40, seed: 43 }));
    const selection = block.models[0].model_selection;
    expect(selection).toBeTruthy();
    const names = selection.candidates.map((candidate: any) => candidate.name);
    expect(names).toContain('mean');
    expect(names).toContain('time_trend');
    expect(names).toContain('log_ctl');
    expect(names).toContain('distributed_load');
    expect(selection.candidates.filter((candidate: any) => candidate.adopted)).toHaveLength(1);
    expect(selection.note).toMatch(/required margin|adopted/i);
  });

  it('counts excluded sessions in the audit rather than dropping them silently', () => {
    const fixture = syntheticAthlete({ sessions: 20, seed: 47 });
    fixture.sessions[2] = { ...fixture.sessions[2], avg_hr: undefined };
    fixture.sessions[5] = { ...fixture.sessions[5], duration_minutes: 8, duration_seconds: undefined };
    const block = blockFor(fixture);
    expect(block.comparability.excluded).toBeGreaterThanOrEqual(2);
    expect(block.window.excluded.not_comparable).toBeGreaterThanOrEqual(2);
    expect(block.evidence_gaps.join(' ')).toMatch(/not comparable/i);
  });
});