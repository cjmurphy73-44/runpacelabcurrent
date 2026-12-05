import {splitMetric,splitMetricKind} from "@/lib/splitMetrics";

// Compact list facts from saved session summaries, not stream-derived
// physiological conclusions. Saved average pace can include pauses.
const finite=v=>typeof v==="number"&&Number.isFinite(v);
const metricLabels={pace_km:"Avg pace",pace_100m:"Avg pace",
  pace_500m:"Avg pace",speed_kmh:"Avg speed"};
const maxKmhBySport={
 running:45,trail_running:45,walking:25,hiking:25,swimming:18,
 cycling:120,mountain_biking:100,e_bike:120,rowing:45,kayaking:45,
};
export function presentRecentWorkoutFacts(row){
 if(!row||typeof row.sport!=="string")return {facts:[],rate:null};
 const seconds=finite(row.duration_seconds)&&row.duration_seconds>0&&row.duration_seconds<=43200
   ?row.duration_seconds:finite(row.duration_minutes)&&row.duration_minutes>0&&row.duration_minutes<=720
    ?row.duration_minutes*60:null;
 const distance=finite(row.distance_km)&&row.distance_km>0&&row.distance_km<=1000
   ?row.distance_km:null;
 const facts=[];
 if(seconds!==null)facts.push(`${Math.round(seconds/60)} min`);
 if(distance!==null)facts.push(distance<1?`${Math.round(distance*1000)} m`:`${Number(distance.toFixed(2))} km`);
 if(finite(row.avg_hr)&&row.avg_hr>=40&&row.avg_hr<=240)
   facts.push(`${Math.round(row.avg_hr)} bpm avg`);
 let rate=null;
 const kind=splitMetricKind(row.sport);
 if(seconds!==null&&distance!==null&&kind!=="not_applicable"){
   const kmh=distance/seconds*3600;
   if(kmh>=0.2&&kmh<=(maxKmhBySport[row.sport]||90)){
    const metric=splitMetric({duration_s:seconds,distance_km:distance},row.sport);
    if(metric.source==="elapsed_average"&&metric.text!=="—"){
      rate={label:metricLabels[kind]||"Avg speed",value:metric.text,
       note:"Calculated from saved distance and duration. Device moving-time definitions and pauses may affect this average."};
    }
   }
 }
 return {facts,rate};
}
