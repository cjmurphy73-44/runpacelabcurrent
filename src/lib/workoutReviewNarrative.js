import { presentRecentWorkoutFacts } from "./recentWorkoutFacts";
import { workoutLoadPresentation } from "./workoutLoadPresentation";
import { describeWorkoutRecording } from "./workoutRecordingEvidence";

const finitePositive=n=>typeof n==="number"&&Number.isFinite(n)&&n>0;
const niceDistance=n=>n<1?`${Math.round(n*1000)} m`:`${Number(n.toFixed(2))} km`;
export function explainWorkoutReview(workout,{verifiedOriginal=false}={}){
 const rate=presentRecentWorkoutFacts(workout);
 const load=workoutLoadPresentation(workout);
 const recording=describeWorkoutRecording(workout,{archivedReadback:verifiedOriginal});
 const durationSeconds=finitePositive(workout?.duration_seconds)&&workout.duration_seconds<=43200?workout.duration_seconds:
   finitePositive(workout?.duration_minutes)&&workout.duration_minutes<=720?workout.duration_minutes*60:null;
 const distance=finitePositive(workout?.distance_km)&&workout.distance_km<=1000?
   workout.distance_km:null;
 const hr=finitePositive(workout?.avg_hr)&&workout.avg_hr>=40&&workout.avg_hr<=240?
   Math.round(workout.avg_hr):null;
 const tiles=[
   {label:"Time",value:durationSeconds!==null?`${Math.round(durationSeconds/60)} min`:"Not recorded"},
   {label:"Distance",value:distance!==null?niceDistance(distance):"Not recorded"},
   {label:rate.rate?.label||"Average HR",value:rate.rate?.value||(hr!==null?`${hr} bpm`:"Not recorded"),
     note:rate.rate?.note||null},
 ];
 const available=tiles.filter(t=>t.value!=="Not recorded").length;
 const observation=available===0?"This saved session has limited summary measurements. Add a verified recording for deeper analysis.":
   distance!==null&&durationSeconds!==null?
     "Distance and time are available from this saved session. Average pace or speed is descriptive, not proof of a change in fitness.":
   "Saved session measurements are available, but a complete pace or speed comparison needs both valid distance and duration.";
 const loadStatement=load.amount==="Load unavailable"?
   "No verified training-load amount is available for this session.":
   `${load.amount} is labelled ${load.label.toLowerCase()}. It is a modelled load, not a direct measure of adaptation.`;
 const quality=recording.state==="verified_original"?"verified_original":
   recording.state==="inline_usable"?"inline_usable":
   recording.state==="partial_inline"?"partial":
   recording.state==="archived_unverified"?"unverified_original":"summary";
 return {tiles,observation,loadStatement,quality,recordingLabel:recording.label,
   hrEligible:recording.hrZonesEligible,hasMeasurements:available>0};
}
