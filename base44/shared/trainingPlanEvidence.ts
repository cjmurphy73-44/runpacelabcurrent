import { buildMultisportTrainingTimeline } from './multisportTrainingTimeline.ts';
import { compareRecordedSwimmingPace } from './sportSpecificEvidence.ts';
import { compareMatchedEffort } from './efficiencyComparisons.ts';

// The training-plan generator uses evidence to explain its deterministic
// periodization skeleton. These observations do not authorize increasing
// training volume, medical clearance or automatic plan activation.
const DAY = 86_400_000;
const validDay=(s:unknown):number|null=>{
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return null;
  const t=Date.parse(s+'T00:00:00Z');
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?t:null;
};
export function assessTrainingPlanEvidence(rows:unknown,today:string) {
  const current=validDay(today);
  if(current===null||!Array.isArray(rows)||rows.length>=2000)
    return {state:'unavailable' as const,reason:'incomplete_or_invalid_workout_history'};
  if(rows.some(row=>!row||typeof row.id!=='string'||!row.id ||
       typeof row.athlete_id!=='string'||!row.athlete_id ||
       validDay(row.date)===null)){
    return {state:'unavailable' as const,reason:'unverified_workout_row'};
  }
  const owner=new Set(rows.map(r=>r.athlete_id));
  if(owner.size>1) return {state:'unavailable' as const,reason:'foreign_workout_row'};
  const timeline=buildMultisportTrainingTimeline(rows,today);
  if(timeline.state!=='observational_only')
    return {state:'unavailable' as const,reason:'unavailable_timeline'};
  const all=timeline.weekly_pattern.all;
  const sports=Object.fromEntries(['running','cycling','swimming','other'].map(sport=>{
    const pattern=timeline.weekly_pattern[sport];
    return [sport,{recorded_sessions:timeline.weeks.reduce((n:any,w:any)=>n+w[sport].sessions,0),
      period_comparison:pattern.state,
      recorded_change_percent:pattern.recorded_minutes_change_percent}];
  }));
  const swimming=compareRecordedSwimmingPace(rows,today);
  const running=compareMatchedEffort(rows,today,'running');
  const cycling=compareMatchedEffort(rows,today,'cycling');
  const first=timeline.weeks.slice(0,6).reverse().map(w=>(w as any).all.recorded_minutes);
  const issue=timeline.exclusions;
  const identityIssue=issue.colliding_recordings>0||issue.duplicate_row_ids>0||
    issue.invalid_sessions>0||issue.sessions_missing_source_identity>0;
  // If source identity is uncertain, never use the history to set a new
  // duration baseline: retain conservative tier-based defaults instead.
  const canUseBaseline=!identityIssue && first.filter(v=>v>0).length>=3 &&
    timeline.weeks.slice(0,6).reduce((n,w)=>n+(w as any).all.observed_days,0)>=6;
  return {
    state:'observational_only' as const,
    baseline:canUseBaseline?'observed_history':'unverified_history',
    period_comparison:identityIssue?'withheld':all.state,
    recorded_change_percent:identityIssue?null:all.recorded_minutes_change_percent,
    recorded_sports:sports,
    recording_evidence: {
      state:'saved_metadata_only',
      reported_hr_stream_sessions:rows.filter(row=>row.load_source==='stream' &&
        typeof row.load_coverage_pct==='number' && row.load_coverage_pct>=80 &&
        row.load_coverage_pct<=100).length,
      estimated_summary_sessions:rows.filter(row=>row.load_source==='summary').length,
      original_file_references:rows.filter(row=>typeof row.original_recording_sha256==='string'&&
        /^[a-f0-9]{64}$/i.test(row.original_recording_sha256)).length,
      durable_archive_readback:'not_verified',
    },
    matched_efforts:{
      running:running.state==='descriptive_only'?'descriptive_association':'insufficient_evidence',
      cycling:cycling.state==='descriptive_only'?'descriptive_association':'insufficient_evidence',
      swimming:swimming.state==='descriptive_only'?'descriptive_association':'insufficient_evidence',
    },
    baseline_weekly_minutes:canUseBaseline?first:null,
    excluded_records:{...issue},
    safety:{
      training_clearance:'not_established',
      fitness_change:'not_established',
      auto_progression:'not_authorized',
      user_approval_required:true,
    },
    explanatory_notes:[
      'This plan is a draft. Recorded activity is not a training-safety clearance.',
      'Missing activity days can be missing imports, not verified rest.',
      'Different sports have different physiological measurements and are not interchangeable.',
      'Stream flags and file hashes are reported metadata; original recording archival readback is not verified here.',
      'A power-only cycling recording cannot establish heart-rate zones or heart-rate recovery.',
      ...(!canUseBaseline?['Workout history is insufficient or uncertain, so personal volume ramping is withheld.']:[]),
      ...(identityIssue?['Conflicting or incomplete recording identities prevent trusted trend comparison.']:[]),
    ],
  };
}
