// Single owner-scoped, paginated read contract shared by athlete-facing
// analytical flows. A first-page cap is never evidence of a complete history.
const PAGE_SIZE=250;

export function athleteRowsFromResponse(response: unknown): any[] | null {
 const rows = Array.isArray(response) ? response :
  response && typeof response === 'object' && 'data' in response ? response.data : null;
 return Array.isArray(rows) ? rows : null;
}

export async function readScopedAthleteRows(
 entity:any,athleteId:string,earliest:string,fields:string[],
 maxRows=2000,through?:string,requireRowId=true,
):Promise<any[]>{
 if(!entity?.filter||typeof athleteId!=='string'||!athleteId||
    !/^\d{4}-\d{2}-\d{2}$/.test(earliest)||
    !Number.isInteger(maxRows)||maxRows<PAGE_SIZE||
    maxRows%PAGE_SIZE!==0) throw Error('invalid_scoped_source');
 const result:any[]=[];const ids=new Set<string>();
 const date = { $gte: earliest, ...(through ? { $lte: through } : {}) };
 const scope = { athlete_id: athleteId, date };
 const projection = [
  ...(requireRowId ? ['id'] : []), 'athlete_id', 'date',
  ...fields.filter(field => !['id', 'athlete_id', 'date'].includes(field)),
 ];
 for(let offset=0;offset<maxRows;offset+=PAGE_SIZE){
  const response=await entity.filter(scope, '-date', PAGE_SIZE, offset, projection);
  // SDK versions may return a plain array or a {data:[...]} envelope.
  // Never treat an unknown response as an empty workout history.
  const page=athleteRowsFromResponse(response);
  if(!Array.isArray(page)||page.length>PAGE_SIZE)
   throw Error('history_page_unavailable');
  for(const record of page){
   if(!record||record.athlete_id!==athleteId||
     (requireRowId&&(typeof record.id!=='string'||!record.id||ids.has(record.id)))||
     typeof record.date!=='string'||record.date<earliest||
     (through&&record.date>through))
    throw Error('invalid_owner_history');
   if(requireRowId)ids.add(record.id);
   result.push(record);
  }
  if(page.length<PAGE_SIZE)return result;
 }
 // A full final page can be exhaustive. Probe one more row without requesting
 // workout telemetry or materializing history beyond the ceiling.
 const extra = athleteRowsFromResponse(await entity.filter(scope, '-date', 1, maxRows, projection));
 if (!extra || extra.length > 1) throw Error('history_page_unavailable');
 if (extra.length) throw Error('history_exceeds_limit');
 return result;
}
