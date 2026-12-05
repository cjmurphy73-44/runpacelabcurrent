import { hasVerifiedHrCoverage, measuredChannelCoverage } from "./workoutRecordingEvidence";

// Presentation of saved session prescriptions only: no inferred intervals,
// recovery clearance, substitutions, or automatic schedule changes.
const label={warmup:"Warm-up",interval:"Work interval",recovery:"Recovery interval",
 cooldown:"Cool-down",rest:"Rest",main:"Main set"};
const validTime=v=>typeof v==="number"&&Number.isFinite(v)&&v>0&&v<=43200;
export function presentSavedSteps(session){
 const steps=session?.structured_steps;
 if(!Array.isArray(steps)||steps.length===0)return {state:"not_recorded",steps:[]};
 if(steps.length>40||steps.some(s=>!s||!label[s.type]||!validTime(s.duration_seconds)||
   (s.description!==undefined&&typeof s.description!=="string")||
   (s.description?.length>500)))
   return {state:"unavailable",steps:[]};
 return {state:"available",steps:steps.map((s,i)=>({
  key:`${i}-${s.type}`,name:label[s.type],
  duration:s.duration_seconds%60===0?`${s.duration_seconds/60} min`:
    s.duration_seconds<60?`${Math.round(s.duration_seconds)} sec`:
      `${Math.floor(s.duration_seconds/60)} min ${Math.round(s.duration_seconds%60)} sec`,
  description:s.description?.trim()||null,
  targets:presentSavedStepTargets(s),
 }))};
}
export function presentSessionTitle(session){
 const zone=session?.prescribed_intensity_zone;
 if(typeof zone==="string"&&zone.trim()&&!/^z(?:one)?[\s_-]?[1-5]$/i.test(zone.trim()))
   return zone.trim().slice(0,120);
 return session?.sport?String(session.sport).replace(/_/g," "):"Planned session";
}

// Saved targets only. A missing target is not an instruction to train at zero.
export function presentSavedTargets(session){
 const result=[];
 const bounded=(v,min,max)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max;
 const pace=session?.target_pace;
 if(typeof pace==="string"&&pace.trim()&&pace.length<=100)
  result.push({label:"Target pace",value:pace.trim()});
 const low=session?.target_hr_low,high=session?.target_hr_high;
 if(bounded(low,30,250)&&bounded(high,30,250)&&low<=high)
  result.push({label:"Target HR",value:`${low}–${high} bpm`});
 if(bounded(session?.target_power,1,3000))
  result.push({label:"Target power",value:`${session.target_power} W`});
 return result;
}
export function presentSavedStepTargets(step){
 const sec=step?.target_pace_sec_per_km;
 const pace=typeof sec==="number"&&Number.isFinite(sec)&&sec>=60&&sec<=3600?
  `${Math.floor(Math.round(sec)/60)}:${String(Math.round(sec)%60).padStart(2,"0")} /km`:null;
 return presentSavedTargets({...step,target_pace:pace,target_power:step?.target_power_watts});
}

// Session averages describe the complete saved workout. They cannot establish
// execution of each interval or time spent inside its prescription.
export function compareCompletedPrescription(session, workout) {
  if (!session?.id || !workout?.id || !workout.athlete_id ||
      session.athlete_id !== workout.athlete_id ||
      workout.training_plan_session_id !== session.id ||
      (session.completed_workout_id && session.completed_workout_id !== workout.id)) return null;
  const bounded = (value, min, max) =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
  const plannedMinutes = bounded(session.prescribed_duration_minutes, 1, 720)
    ? session.prescribed_duration_minutes : null;
  const recordedMinutes = bounded(workout.duration_seconds, 1, 43200)
    ? workout.duration_seconds / 60
    : bounded(workout.duration_minutes, 1, 720) ? workout.duration_minutes : null;
  const sameSport = Boolean(session.sport && session.sport === workout.sport);
  const comparisons = [];
  const low = session.target_hr_low, high = session.target_hr_high;
  if (sameSport && bounded(low, 30, 250) && bounded(high, low, 250)) {
    comparisons.push({
      label: "Heart rate", target: `${low}–${high} bpm`,
      recorded: hasVerifiedHrCoverage(workout) && bounded(workout.avg_hr, 30, 250)
        ? `${Math.round(workout.avg_hr)} bpm average` : null,
    });
  }
  if (sameSport && bounded(session.target_power, 1, 3000)) {
    const coverage = measuredChannelCoverage(workout, "power");
    comparisons.push({
      label: "Power", target: `${session.target_power} W`,
      recorded: coverage && recordedMinutes !== null &&
        coverage.seconds >= Math.max(60, recordedMinutes * 60 * 0.8) && bounded(workout.avg_power, 0, 2500)
        ? `${Math.round(workout.avg_power)} W average` : null,
    });
  }
  return {
    plannedMinutes, recordedMinutes, sameSport, comparisons,
    differenceMinutes: plannedMinutes !== null && recordedMinutes !== null
      ? Math.round(recordedMinutes - plannedMinutes) : null,
  };
}
