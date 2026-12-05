// Read-only sport-specific evidence. Distinct sessions at similar distances
// permit a descriptive swimming pace comparison, NEVER a fitness inference.
// No pool length, stroke, open-water conditions, elapsed-vs-moving time or
// device calibration is verified from the current workout-history contract.
const DAY = 86_400_000;
const dated = (s: unknown): number | null => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const ms = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10)===s ? ms:null;
};
const numeric=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const median=(arr:number[])=>{
  const a=[...arr].sort((x,y)=>x-y),i=Math.floor(a.length/2);
  return a.length%2?a[i]:(a[i-1]+a[i])/2;
};
const round=(n:number)=>Number(n.toFixed(2));
const SHA=/^[a-f0-9]{64}$/i;
function recordingIdentity(r:any):string|null {
  if(typeof r.source_provider==='string' &&
     typeof r.provider_activity_id==='string' &&
     r.provider_activity_id.length>0 && r.provider_activity_id.length<=256) {
    return JSON.stringify([r.source_provider.toLowerCase(),r.provider_activity_id]);
  }
  if(typeof r.original_recording_sha256==='string' && SHA.test(r.original_recording_sha256))
    return 'sha:'+r.original_recording_sha256.toLowerCase();
  return null;
}
export function compareRecordedSwimmingPace(history:unknown,referenceDay:string) {
  const now=dated(referenceDay);
  if(now===null || !Array.isArray(history)) return {state:'unavailable' as const,reason:'invalid_history'};
  const seenId=new Set<string>(),seenIdentity=new Set<string>();
  const rows:{date:string;age:number;distance:number;pace:number}[]=[];
  let excludedInvalid=0,excludedUnverified=0,excludedDuplicates=0;
  for(const r of history){
    if(!r || r.sport!=='swimming')continue;
    const when=dated(r.date);
    if(when===null || when>now || when<now-55*DAY)continue;
    if(typeof r.id!=='string'||!r.id || seenId.has(r.id)){excludedDuplicates++;continue;}
    seenId.add(r.id);
    const identifier=recordingIdentity(r);
    if(!identifier){excludedUnverified++;continue;}
    if(seenIdentity.has(identifier)){excludedDuplicates++;continue;}
    seenIdentity.add(identifier);
    const distance=r.distance_km;
    const minutes=numeric(r.duration_seconds)&&r.duration_seconds>0
      ?r.duration_seconds/60:r.duration_minutes;
    if(!numeric(distance)||distance<0.4||distance>10 ||
       !numeric(minutes)||minutes<5||minutes>240){
      excludedInvalid++;continue;
    }
    const pace=minutes*60/(distance*10); // seconds / 100m
    if(pace<35||pace>600){excludedInvalid++;continue;}
    rows.push({date:r.date,age:(now-when)/DAY,distance,pace});
  }
  const older=rows.filter(r=>r.age>=28&&r.age<=55);
  const recent=rows.filter(r=>r.age>=0&&r.age<=21);
  const insufficient=(olderCount:number,recentCount:number)=>({
    state:'insufficient_comparable_sessions' as const,sport:'swimming',
    metric:'recorded_seconds_per_100m',older_candidates:olderCount,
    recent_candidates:recentCount,required_per_window:3,
    excluded_invalid:excludedInvalid,excluded_unknown_identity:excludedUnverified,
    excluded_duplicates:excludedDuplicates,
  });
  if(older.length<3||recent.length<3 || excludedDuplicates>0)
    return insufficient(older.length,recent.length);
  const anchor=median(older.map(r=>r.distance));
  const near=(r:typeof rows[number])=>Math.abs(r.distance-anchor)<=Math.max(0.1,anchor*0.1);
  const oldMatched=older.filter(near),newMatched=recent.filter(near);
  const oldDays=new Set(oldMatched.map(r=>r.date)).size;
  const newDays=new Set(newMatched.map(r=>r.date)).size;
  if(oldMatched.length<3||newMatched.length<3||oldDays<3||newDays<3)
    return insufficient(oldMatched.length,newMatched.length);
  const oldPace=median(oldMatched.map(r=>r.pace));
  const newPace=median(newMatched.map(r=>r.pace));
  return {
    state:'descriptive_only' as const,sport:'swimming',
    metric:'recorded_seconds_per_100m',reference_day:referenceDay,
    matching:{reference_distance_km:round(anchor),distance_tolerance_percent:10},
    older:{sessions:oldMatched.length,distinct_days:oldDays,
      median_seconds_per_100m:round(oldPace),age_days:'28_to_55'},
    recent:{sessions:newMatched.length,distinct_days:newDays,
      median_seconds_per_100m:round(newPace),age_days:'0_to_21'},
    recorded_pace_change_percent:round((newPace/oldPace-1)*100),
    quality:'recorded_session_summaries_only' as const,
    fitness_change:'not_established' as const,
    uncertainty:[
      'A lower recorded seconds-per-100m value is descriptive, not proof of improved swimming fitness.',
      'Pool length, turns, open-water conditions, temperature, assistance and pauses were not verified.',
      'The comparison includes different sessions, not controlled repeat trials.',
      'A file or provider identifier does not establish complete original recording durability.',
    ],
  };
}
