import {sportLabel} from "./sportCatalog";
export function validHistoryDay(value){
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const t=Date.parse(value+"T00:00:00Z");
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===value;
}
export function historyDateRange(from,to){
 if((from&&!validHistoryDay(from))||(to&&!validHistoryDay(to))||(from&&to&&from>to))
  return {valid:false,range:null};
 return {valid:true,range:from||to?{...(from?{$gte:from}:{}),...(to?{$lte:to}:{})}:null};
}
export function mergeHistoryPages(pages,pageSize=50){
 const seen=new Set(),rows=[];
 let inconsistent=false,expected=null;
 for(const page of pages||[]){
  if(!Array.isArray(page)){inconsistent=true;break;}
  if(expected!==null&&page[0]?.id!==expected){inconsistent=true;break;}
  if(page.slice(0,pageSize).some(row=>!row?.id||seen.has(row.id))){inconsistent=true;break;}
  for(const row of page.slice(0,pageSize)){seen.add(row.id);rows.push(row);}
  expected=page.length>pageSize?page[pageSize]?.id:null;
 }
 return {rows,inconsistent};
}
export function searchLoadedWorkouts(rows,search){
 const terms=String(search||"").trim().toLowerCase().split(/\s+/).filter(Boolean);
 return rows.filter(row=>{
  const text=[sportLabel(row.sport),row.sport,row.date].join(" ").toLowerCase();
  return terms.every(term=>text.includes(term));
 });
}
