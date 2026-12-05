import { describe, it, expect, vi } from 'vitest';
import { runningFitnessEvidence } from '../../../base44/shared/runningFitnessEvidence';
import { buildCombinedAthleteUnderstanding } from '../../../base44/shared/athleteUnderstanding';
import { privateJournalObservations } from '../../../base44/shared/privateJournalObservations';
import { handleAthleteHealthJournal } from '../../../base44/shared/athleteHealthJournal';

const TODAY = '2026-11-29';
const daysAgo = (n:number) => new Date(Date.parse(TODAY+'T00:00:00Z') - n*86400000).toISOString().slice(0,10);
const run = (id:string, n:number, min=45, extras:Record<string,any>={}) => ({
  id, athlete_id:'athleteA', date:daysAgo(n), sport:'running', duration_minutes:min,
  distance_km:9, avg_hr:145, load_source:'summary', ...extras,
});
describe('running fitness evidence', () => {
  it('reports missing repeat observations instead of fabricating a fitness change',()=>{
    const e=runningFitnessEvidence([run('one',0),run('two',18)],TODAY);
    expect(e.state).toBe('observational_only');
    expect(e.change_state).toBe('insufficient_repeat_observations');
    expect(e.recent_recorded_minutes_change_percent).toBeNull();
    expect(e.fitness_inference).toBe('not_established');
    expect(e.matched_effort.state).toBe('insufficient_comparable_sessions');
  });
  it('counts distinct days and known running minutes without mixing cycling or duplicates',()=>{
    const xs=[0,3,6,14,17,20].map((n,i)=>run('r'+i,n,n<14?30:60));
    xs.push({...xs[0]}, {...xs[0],id:'bike',sport:'cycling',duration_minutes:500});
    const e=runningFitnessEvidence(xs,TODAY);
    expect(e.recent_14d).toMatchObject({sessions:3,recorded_minutes:90,distinct_days:3});
    expect(e.previous_14d).toMatchObject({sessions:3,recorded_minutes:180,distinct_days:3});
    expect(e.recent_recorded_minutes_change_percent).toBe(-50);
    expect(e.fitness_inference).toBe('not_established');
  });
  it('never upgrades unverified summary HR into comparable running fitness',()=>{
    const xs=[0,3,6,30,33,36].map((n,i)=>run('r'+i,n,40,{load_source:'summary',load_coverage_pct:100}));
    expect(runningFitnessEvidence(xs,TODAY).matched_effort.state)
      .toBe('insufficient_comparable_sessions');
  });
  it('requires repeatable HR-stream coverage for descriptive comparison',()=>{
    const xs=[0,4,8,30,35,40].map((n,i)=>run('r'+i,n,40,{duration_seconds:2400,
      load_source:'stream',load_coverage_pct:95,avg_hr:145,distance_km:i<3?8.2:8}));
    const result=runningFitnessEvidence(xs,TODAY);
    expect(result.matched_effort.state).toBe('descriptive_only');
    expect(result.matched_effort.relative_change_percent).toBeGreaterThan(0);
    expect(result.fitness_inference).toBe('not_established');
  });
  it('never exposes diary data through the combined athlete understanding API',()=>{
    const workout=[{...run('a',0),private_journal:'TOP-SECRET'}];
    const report=buildCombinedAthleteUnderstanding(workout,[],TODAY);
    expect(report.privacy.journal_included).toBe(false);
    expect(JSON.stringify(report)).not.toContain('TOP-SECRET');
    expect(report.running_fitness_evidence.fitness_inference).toBe('not_established');
  });
});
describe('private athlete diary observations',()=>{
  it('returns descriptive counts but never raw notes, inferred phase or fitness prescriptions',()=>{
    const rows=[
      {date:daysAgo(2),period_started:true,symptoms:['cramps','fatigue'],energy:2,
        symptom_severity:3,notes:'PRIVATE-SENSITIVE-DETAIL'},
      {date:daysAgo(1),symptoms:['cramps'],energy:3,symptom_severity:2},
    ];
    const e=privateJournalObservations(rows,TODAY);
    expect(e.state).toBe('self_reported_observations_only');
    expect(e.recorded_days_last_28d).toBe(2);
    expect(e.unrecorded_days_last_28d).toBe(26);
    expect(e.symptoms_by_recorded_day.cramps).toBe(2);
    expect(JSON.stringify(e)).not.toContain('PRIVATE-SENSITIVE-DETAIL');
    expect(JSON.stringify(e)).not.toContain('ovulation_date');
  });
  it('reports observed start gaps and separates symptom check-ins and rating denominators', () => {
    const summary = privateJournalObservations([
      { date: daysAgo(70), period_started: true },
      { date: daysAgo(42), period_started: true },
      { date: daysAgo(10), period_started: true, energy: 2, symptoms: ['cramps'] },
      { date: daysAgo(9), symptoms: [], symptom_severity: 0 },
      { date: daysAgo(8), flow: 'light' },
    ], TODAY);
    expect(summary).toMatchObject({
      recorded_days_last_28d: 3,
      symptom_check_in_days_last_28d: 2,
      symptoms_by_recorded_day: { cramps: 1 },
      severity_rated_days_last_28d: 1,
      energy_rated_days_last_28d: 1,
      energy_median_if_recorded: 2,
      logged_start_spacing_last_90d: {
        reported_starts: 3, gaps: 2, median_days: 30, shortest_days: 28, longest_days: 32,
      },
    });
  });
  it('fails closed on duplicate or future dates',()=>{
    const row={date:daysAgo(1),symptoms:['fatigue']};
    expect(privateJournalObservations([row,row],TODAY).state).toBe('unavailable');
    expect(privateJournalObservations([{date:'2026-12-01'}],TODAY).state).toBe('unavailable');
  });
});
function request(action:string){
  return new Request('https://fixture.test/athleteHealthJournal',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action}),
  });
}
function base44(owner=true, consent=true){
  const data=[{id:'journal1',athlete_id:'athleteA',date:daysAgo(1),
    energy:3,notes:'PRIVATE-RAW-NOTE',symptoms:['fatigue']}];
  const entities={
    User:{get:vi.fn(async()=>({id:'userA',data:{}}))},
    AthleteProfile:{filter:vi.fn(async()=>[{id:'athleteA',created_by_id:owner?'userA':'different'}])},
    AthleteHealthConsent:{filter:vi.fn(async()=>consent?[{id:'c1',athlete_id:'athleteA',enabled:true}]:[])},
    AthleteHealthJournal:{filter:vi.fn(async()=>data),upsert:vi.fn(),delete:vi.fn()},
  };
  return {auth:{me:vi.fn(async()=>({id:'userA'}))},asServiceRole:{entities}};
}
describe('private journal insights HTTP boundary',()=>{
  it('is disabled by default and never reads sensitive storage',async()=>{
    const app=base44();
    const res=await handleAthleteHealthJournal(app,request('insights'),false);
    expect(res.status).toBe(503);
    expect(app.asServiceRole.entities.AthleteHealthJournal.filter).not.toHaveBeenCalled();
  });
  it('requires owner and explicit consent',async()=>{
    const foreign=base44(false);
    expect((await handleAthleteHealthJournal(foreign,request('insights'),true)).status).toBe(404);
    const absent=base44(true,false);
    expect((await handleAthleteHealthJournal(absent,request('insights'),true)).status).toBe(403);
    expect(absent.asServiceRole.entities.AthleteHealthJournal.filter).not.toHaveBeenCalled();
  });
  it('returns no raw diary text and no-store with owner-only consented request',async()=>{
    const app=base44();
    const res=await handleAthleteHealthJournal(app,request('insights'),true);
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const body=await res.json();
    expect(body.sharing).toMatchObject({coach:false,ai:false,athlete_state:false});
    expect(JSON.stringify(body)).not.toContain('PRIVATE-RAW-NOTE');
  });
});
