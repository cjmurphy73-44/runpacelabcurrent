import React from "react";
import { useFitness } from "@/context/FitnessContext";

// These are display-only observations, not medical clearance, injury diagnosis,
// return-to-training advice, or permission to change a prescribed workout.
// Readiness is only current when saved for the athlete's local calendar day.
export function describeTodayObservations({metrics=[],today,tsb}={}){
 const date=/^\d{4}-\d{2}-\d{2}$/.test(today||"")?today:null;
 const scores=Array.isArray(metrics)&&date?metrics.filter(row=>row?.date===date&&
   typeof row.readiness_score==="number"&&Number.isFinite(row.readiness_score)&&
   row.readiness_score>=0&&row.readiness_score<=100):[];
 const observations=[];
 if(scores.length===1){
  observations.push(`Saved readiness observation today: ${Math.round(scores[0].readiness_score)}/100`);
 }
 if(typeof tsb==="number"&&Number.isFinite(tsb)&&Math.abs(tsb)<=1000){
  observations.push(`Modelled training balance: ${tsb>0?"+":""}${Math.round(tsb)}`);
 }
 if(!observations.length)return null;
 return {
  summary:observations.join(" · "),
  limitation:"These numbers are not a medical recovery assessment or permission to alter your training. Review the planned session and any coach restrictions.",
 };
}
export default function TodayFocusLine({athlete,today}){
 const {dailyMetrics} = useFitness() || {};
 const observation=describeTodayObservations({metrics:dailyMetrics,today,tsb:athlete?.current_tsb});
 if(!observation)return null;
 return <div className="border-t border-border pt-3 space-y-1 text-xs text-muted-foreground" role="status">
  <p className="font-medium text-foreground">{observation.summary}</p>
  <p>{observation.limitation}</p>
 </div>;
}
