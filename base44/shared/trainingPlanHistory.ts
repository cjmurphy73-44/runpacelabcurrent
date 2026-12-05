// Owner-scoped, date-bounded, exhaustive read for draft generation.
// A fixed first page is not a trustworthy baseline for active athletes.
const PAGE=250;
const MAX=2000;
const DAY=86400000;
const FIELDS=[
  'id','athlete_id','date','sport','duration_seconds','duration_minutes',
  'distance_km','avg_hr','avg_power','session_trimp','session_tss',
  'load_source','load_coverage_pct','source_provider','provider_activity_id',
  'original_recording_sha256','source_format',
];
export async function readTrainingPlanHistory(
  entity:any, athleteId:string, today:string,
):Promise<any[]> {
  if(!entity?.filter || !/^[A-Za-z0-9_-]{1,128}$/.test(athleteId) ||
     typeof today!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(today))
    throw new Error('history_invalid_request');
  const now=Date.parse(today+'T00:00:00Z');
  if(!Number.isFinite(now)||new Date(now).toISOString().slice(0,10)!==today)
    throw new Error('history_invalid_date');
  const earliest=new Date(now-89*DAY).toISOString().slice(0,10);
  const rows:any[]=[];
  const seen=new Set<string>();
  for(let offset=0;offset<MAX;offset+=PAGE){
    const page=await entity.filter({athlete_id:athleteId,date:{$gte:earliest,$lte:today}},
      '-date',PAGE,offset,FIELDS);
    if(!Array.isArray(page)||page.length>PAGE)throw new Error('history_unverified_page');
    for(const row of page){
      if(!row||row.athlete_id!==athleteId||typeof row.id!=='string'||!row.id||
        typeof row.date!=='string'||row.date<earliest||row.date>today||
        seen.has(row.id))throw new Error('history_unverified_row');
      rows.push(row);seen.add(row.id);
    }
    if(page.length<PAGE)return rows;
  }
  throw new Error('history_exceeds_limit');
}
