// Avoid refetch storms on browser focus while ensuring webhook-created workouts
// become visible when an athlete returns to an already-open dashboard.
// A failed refresh does not advance the success timestamp.
export const ATHLETE_HOME_REFRESH_MS=3*60*1000;
export function shouldRefreshAthleteHome({now,lastSuccess,visible,online,inFlight}){
 return Number.isFinite(now)&&now>=0&&visible===true&&online===true&&
   inFlight!==true&&(!Number.isFinite(lastSuccess)||now-lastSuccess>=ATHLETE_HOME_REFRESH_MS);
}
