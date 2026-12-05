import React from "react";
import {Link} from "react-router-dom";
import moment from "moment";
import {useQuery} from "@tanstack/react-query";
import {useAuth} from "@/lib/AuthContext";
import {loadActiveSchedule} from "@/services/activeSchedule";
import HomeTrainingWeek from "@/components/dashboard/HomeTrainingWeek";

export default function PlanWeekFocus({athleteId,plan,injury}){
 const {user}=useAuth();
 const start=moment().format("YYYY-MM-DD");
 const end=moment(start).add(6,"days").format("YYYY-MM-DD");
 const schedule=useQuery({
  queryKey:["active-schedule",user?.id,athleteId,start],
  enabled:Boolean(user?.id&&athleteId),retry:false,
  queryFn:()=>loadActiveSchedule(athleteId,start,end),
 });
 const phase=Array.isArray(plan?.macrocycle)?plan.macrocycle.find(w=>
  typeof w?.start_date==="string"&&typeof w?.end_date==="string"&&w.start_date<=start&&w.end_date>=start):null;
 return <section aria-label="Current training week" className="space-y-3 rounded-xl border p-4">
  <div className="flex flex-wrap justify-between gap-2">
   <h2 className="font-heading text-lg font-semibold">Your current training week</h2>
   <Link to="/calendar" className="text-sm font-medium text-primary hover:underline">Open calendar</Link>
  </div>
  {phase&&<p className="text-sm font-medium">Week {phase.week_number} · {phase.phase}</p>}
  {phase?.key_session&&!injury?.loading&&!injury?.unavailable&&injury?.level==="none"&&
   <p className="text-xs text-muted-foreground">Original plan focus: {phase.key_session}</p>}
  {schedule.isPending?<p role="status" className="text-sm text-muted-foreground">Loading saved sessions…</p>:
   schedule.isError||schedule.data?.plan?.id!==plan.id?
    <p role="status" className="text-sm text-muted-foreground">The active week could not be confirmed for this plan. Review the calendar before training.</p>:
    <HomeTrainingWeek schedule={schedule.data}/>}
  <p className="text-xs text-muted-foreground">This is the saved schedule, not a new recommendation. Current coaching restrictions take precedence.</p>
 </section>;
}
