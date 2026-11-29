// Presentation gates for modelled readiness. A score is not a diagnosis,
// and a stale server score is not evidence of current recovery.
const finite = v=>typeof v === "number" && Number.isFinite(v);
const day = s=>typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s+"T00:00:00Z")) &&
  new Date(Date.parse(s+"T00:00:00Z")).toISOString().slice(0,10)===s;
export function presentReadiness(readiness) {
  if (!readiness) return {state:"loading",score:null};
  if (readiness.freshness==="stale") return {
    state:"stale",score:null,observedOn:day(readiness.observed_on)?readiness.observed_on:null,
  };
  if (readiness.freshness==="missing") return {state:"missing",score:null};
  if (readiness.freshness!=="recent" || !day(readiness.observed_on) ||
      !finite(readiness.data_age_days) || readiness.data_age_days<0 ||
      readiness.data_age_days>1) return {state:"unavailable",score:null};
  const value=readiness.score;
  if (!finite(value) || value<0 || value>100) return {state:"insufficient",score:null};
  const hasBaseline=readiness.has_baseline===true;
  const label = !hasBaseline ? "Limited baseline" :
    value>=85 ? "Higher modelled readiness" :
    value>=70 ? "Above-midrange estimate" :
    value>=50 ? "Midrange estimate" : "Lower modelled readiness";
  return {
    state:"current",score:value,label,observedOn:readiness.observed_on,
    hasBaseline,signalCount:Number.isInteger(readiness.signal_count) &&
      readiness.signal_count>=0 ? readiness.signal_count:null,
  };
}
