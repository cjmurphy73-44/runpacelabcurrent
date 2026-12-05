// An explicitly incomplete, source-labelled view of workouts already loaded
// by Home. Never use it as science evidence, readiness, fitness, clearance,
// coaching guidance, or proof that days with zero rows are rest days.
const DAY_MS = 86_400_000;
const RUNNING = new Set(['running','trail_running','treadmill_running']);
export function summarizeVisibleWorkouts(workouts, athleteId, referenceDate = new Date().toISOString().slice(0,10)) {
  if (!Array.isArray(workouts) || !athleteId || workouts.length > 60 ||
      typeof referenceDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) return null;
  const today = Date.parse(referenceDate + 'T00:00:00Z');
  if (!Number.isFinite(today)) return null;
  const weeks=Array.from({length:8},(_,weeksAgo)=>({weeksAgo,minutes:0,sessions:0}));
  const sports=new Map();
  const seen=new Set();
  let sessions=0, minutes=0;
  for (const row of workouts) {
    if (!row || row.athlete_id !== athleteId || typeof row.id !== 'string' ||
        !row.id || seen.has(row.id) || typeof row.date !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) continue;
    const timestamp=Date.parse(row.date+'T00:00:00Z');
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0,10)!==row.date) continue;
    seen.add(row.id);
    const age=Math.floor((today-timestamp)/DAY_MS);
    if (!Number.isFinite(age) || age<0 || age>=56) continue;
    const duration=Number.isFinite(row.duration_seconds) && row.duration_seconds>0
      ? row.duration_seconds/60 : Number.isFinite(row.duration_minutes)?row.duration_minutes:NaN;
    if (!Number.isFinite(duration) || duration <=0 || duration>720 ||
        typeof row.sport !== 'string' || !/^[a-z_]{1,48}$/.test(row.sport)) continue;
    const bucket=Math.floor(age/7);
    sessions++; minutes+=duration;
    const existing=sports.get(row.sport) || {sport:row.sport,minutes:0,sessions:0};
    existing.minutes+=duration;existing.sessions++;
    sports.set(row.sport,existing);
    if (RUNNING.has(row.sport)) {
      weeks[bucket].minutes+=duration;weeks[bucket].sessions++;
    }
  }
  if (!sessions) return null;
  return {
    state:'limited_saved_workouts',
    sessions,minutes:Math.round(minutes),
    weeks:weeks.map(w=>({...w,minutes:Math.round(w.minutes)})),
    sports:[...sports.values()].sort((a,b)=>b.minutes-a.minutes)
      .slice(0,4).map(s=>({...s,minutes:Math.round(s.minutes)})),
    truncated: workouts.length===60,
    source:'owner_scoped_dashboard_workout_list',
  };
}
