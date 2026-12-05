// One source boundary for Plan page state. Storage outages must not be
// misrepresented as "no plan" and invite duplicate plan generation.
export async function loadCurrentAthletePlan(entities,athleteId) {
 if(typeof athleteId!=="string"||!athleteId||!entities?.TrainingPlan?.filter)
   throw new Error("plan_source_unavailable");
 const [drafts,active]=await Promise.all([
   entities.TrainingPlan.filter({athlete_id:athleteId,status:"draft"},"-created_date",2),
   entities.TrainingPlan.filter({athlete_id:athleteId,status:"active"},"-created_date",2),
 ]);
 if(!Array.isArray(drafts)||!Array.isArray(active)||
    active.length>1||
    drafts.some(p=>!p||!p.id||p.athlete_id!==athleteId||p.status!=="draft")||
    active.some(p=>!p||!p.id||p.athlete_id!==athleteId||p.status!=="active"))
   throw new Error("plan_history_unverified");
 return {plan:drafts[0]||active[0]||null,activePlan:active[0]||null,
   hasDraft:drafts.length>0,multipleDrafts:drafts.length>1};
}
