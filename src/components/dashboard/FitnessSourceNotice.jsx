import React from "react";
import {Button} from "@/components/ui/button";
import {useFitness} from "@/context/FitnessContext";

// A saved workout is not a verified recovery measurement. Never present a
// failed owner-scoped source read as a rest day, zero load or no recorded data.
export default function FitnessSourceNotice(){
 const state=useFitness();
 if(!state?.dataUnavailable)return null;
 return <div role="status" aria-label="Training data connection status"
   className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
   <div className="space-y-1">
     <p className="font-medium">Some training data could not be verified</p>
     <p className="text-xs text-muted-foreground">
       {state.metricsUnavailable && state.sessionsUnavailable
         ? "Workout and recovery data need refreshing."
         : state.metricsUnavailable ? "Recovery measurements need refreshing."
         : "Workout history needs refreshing."}
       {" "}No missing readings have been interpreted as zero or rest.
     </p>
   </div>
   <Button size="sm" variant="outline" onClick={()=>void state.reload()}>Retry data</Button>
 </div>;
}
