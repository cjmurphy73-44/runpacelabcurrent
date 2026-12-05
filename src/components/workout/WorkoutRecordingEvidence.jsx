import React from "react";
import { describeWorkoutRecording } from "@/lib/workoutRecordingEvidence";

// Descriptive evidence status only. A persisted SHA reference is not proof
// of archive readback; elapsed coverage is not HR or power channel coverage.
export default function WorkoutRecordingEvidence({workout,verifiedOriginal=false,recoveryAvailable=false}){
 const state=describeWorkoutRecording(workout,{archivedReadback:verifiedOriginal});
 return <section aria-label="Recording evidence and completeness"
   className="rounded-lg border border-border/70 p-3 space-y-2 text-sm">
   <div className="flex flex-wrap items-center justify-between gap-2">
     <p className="font-semibold">Recording quality</p>
     <span className="rounded-full border px-2 py-1 text-xs text-muted-foreground">{state.label}</span>
   </div>
   {state.state === "summary_only" && <p className="text-sm text-muted-foreground">
     Saved workout totals are available. Time in heart-rate zones and splits need a recording.
   </p>}
   {recoveryAvailable && <p className="text-sm text-muted-foreground">
     Recover or attach the original below to add detail to this workout.
   </p>}
   {state.notes.length > 0 && <details className="text-xs text-muted-foreground">
     <summary className="flex min-h-10 cursor-pointer items-center font-medium">Coverage and source details</summary>
     <ul className="mt-1 list-disc space-y-1 pl-4">
       {state.notes.map((note,i)=><li key={i}>{note}</li>)}
     </ul>
   </details>}
 </section>;
}
