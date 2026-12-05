import React from "react";
import {useQuery} from "@tanstack/react-query";
import {base44} from "@/api/base44Client";
import {loadWeeklyVolumeSnapshot} from "@/services/weeklyVolumeSnapshot";
import {CalendarRange} from "lucide-react";
import {Button} from "@/components/ui/button";
import moment from "moment";

// Weekly totals are owner-scoped and never fabricated on a source failure.
// Only the active plan contributes prescribed minutes.
export default function WeeklyVolumeLine({athleteId}) {
  const start=moment().startOf("isoWeek").format("YYYY-MM-DD");
  const end=moment().endOf("isoWeek").format("YYYY-MM-DD");
  const data=useQuery({
    queryKey:["weekly-volume-v2",athleteId,start,end],
    enabled:Boolean(athleteId),retry:false,staleTime:60_000,
    queryFn:()=>loadWeeklyVolumeSnapshot(base44.entities,athleteId,start,end),
  });
  if(data.isPending)return <p role="status" className="text-xs text-muted-foreground">Checking this week’s recorded training…</p>;
  if(data.isError||data.data?.state!=="available")return (
    <div role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>Weekly training totals could not be verified. No zero or rest has been inferred.</span>
      <Button size="sm" variant="outline" onClick={()=>void data.refetch()}>Retry weekly totals</Button>
    </div>
  );
  const {planned_minutes:planned,recorded_minutes:done,active_plan_id:activePlan}=data.data;
  if(!data.isFetching && planned===0&&done===0)
    return <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
      <CalendarRange className="w-3.5 h-3.5 text-primary shrink-0"/>
      No saved sessions for this week. Missing imports may not reflect actual rest.
    </div>;
  const pct=activePlan&&planned>0?Math.min(100,Math.round(done/planned*100)):null;
  return <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
    <CalendarRange className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true"/>
    <span>This week: <span className="text-foreground font-medium tabular-nums">{done}</span>
      {activePlan&&planned>0&&<> of <span className="text-foreground font-medium tabular-nums">{planned}</span></>}
      {" "}recorded minutes
      {pct!==null&&<> · {pct}% of active-plan minutes</>}
    </span>
    {data.isFetching&&<span role="status">Refreshing…</span>}
    <span className="sr-only">{data.data.caveat}</span>
  </div>;
}
