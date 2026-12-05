import {findPreviousDayMetrics} from "./fitnessImpactComparison";
export function interpretDailyLoadCurve(rows,athleteId,date){
 if(!Array.isArray(rows)||typeof athleteId!=="string"||!athleteId||
    typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date))
   return {state:"unavailable",reason:"unverified_daily_metrics"};
 if(rows.length>30||rows.some(r=>!r||typeof r.date!=="string"||
    (r.athlete_id!=null&&r.athlete_id!==athleteId)))
   return {state:"unavailable",reason:"unverified_daily_metrics"};
 const today=rows.filter(r=>r.date===date);
 if(today.length>1)return {state:"unavailable",reason:"duplicate_daily_metrics"};
 if(today.length===0)return {state:"not_calculated"};
 const previousDay=findPreviousDayMetrics(rows,date);
 if(rows.filter(r=>r.date===previousDay?.date).length>1)
  return {state:"unavailable",reason:"duplicate_previous_day_metrics"};
 const finiteOrNull=v=>typeof v==="number"&&Number.isFinite(v)&&
  Math.abs(v)<=1e6?v:null;
 const current={
  calculated_ctl:finiteOrNull(today[0].calculated_ctl),
  calculated_atl:finiteOrNull(today[0].calculated_atl),
  calculated_tsb:finiteOrNull(today[0].calculated_tsb),
 };
 if(Object.values(current).every(v=>v===null))return {state:"not_calculated"};
 const previous=previousDay?{
  calculated_ctl:finiteOrNull(previousDay.calculated_ctl),
  calculated_atl:finiteOrNull(previousDay.calculated_atl),
  calculated_tsb:finiteOrNull(previousDay.calculated_tsb),
 }:null;
 return {state:"available",current,previous,kind:"modelled_training_load",
  notMedicalRecovery:true,workoutContribution:"not_attributable_from_daily_curve"};
}
