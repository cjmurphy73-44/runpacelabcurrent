import React,{useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {base44} from "@/api/base44Client";
import {Button} from "@/components/ui/button";
import {Link} from "react-router-dom";

export default function WorkoutAthleteReflection({workout,accountId,readOnly=false}){
 const client=useQueryClient();
 const [effort,setEffort]=useState("");
 const [note,setNote]=useState("");
 const [editing,setEditing]=useState(false);
 const [saving,setSaving]=useState(false);
 const [message,setMessage]=useState("");
 const [review,setReview]=useState(null);
 const [reviewBusy,setReviewBusy]=useState(false);
 const [reviewError,setReviewError]=useState("");
 const key=["private-workout-reflection",accountId,workout?.athlete_id,workout?.id];
 const query=useQuery({
  queryKey:key,enabled:Boolean(accountId&&workout?.id&&workout?.athlete_id&&!readOnly),retry:false,
  queryFn:async()=>{
   const response=await base44.functions.invoke("athleteSessionReflection",{
     action:"read",workout_id:workout.id,athlete_id:workout.athlete_id,
   });
   const result=response?.data??response;
   if(!result||!["saved","empty"].includes(result.state))throw Error("Reflection unavailable");
   return result;
  },
 });
 if(readOnly)return null;
 const previous=query.data?.reflection;
 const requestReview=async()=>{
  if(!previous||reviewBusy)return;
  setReviewBusy(true);setReviewError("");setReview(null);
  try{
   const response=await base44.functions.invoke("athleteSessionReflection",{
    action:"review",workout_id:workout.id,athlete_id:workout.athlete_id,
    consent_to_review:true,
   });
   const data=response?.data??response;
   if(data?.state!=="review"||data?.plan_review?.plan_unchanged!==true)
    throw Error("Review unavailable");
   setReview(data);
  }catch{
   setReviewError("Your review could not be verified. Your plan and reflection have not been changed.");
  }finally{setReviewBusy(false);}
 };
 const save=async event=>{
  event.preventDefault();
  const value=Number(effort);
  if(!Number.isInteger(value)||value<1||value>10||note.length>500){
   setMessage("Choose an effort from 1 to 10 and keep your note under 500 characters.");return;
  }
  setSaving(true);setMessage("");
  try{
   const response=await base44.functions.invoke("athleteSessionReflection",{
    action:"save",workout_id:workout.id,athlete_id:workout.athlete_id,
    perceived_effort:value,note,
   });
   const result=response?.data??response;
   if(result?.state!=="saved"||result.reflection?.perceived_effort!==value)
     throw Error("Save unverified");
   client.setQueryData(key,result);
   setReview(null);
   setReviewError("");
   setEditing(false);
   setMessage("Your private reflection was saved.");
  }catch{setMessage("Could not save your reflection. Your previous entry, if any, was not replaced here.");}
  finally{setSaving(false);}
 };
 return <section aria-labelledby="workout-reflection-heading" className="rounded-xl border border-border bg-card p-4 sm:p-5 space-y-3">
  <div>
   <h2 id="workout-reflection-heading" className="font-heading text-base font-semibold">How did that session feel?</h2>
   <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Your own assessment, separate from the watch data and AI-generated coach feedback. Private to your account and not automatically used to change your plan.</p>
  </div>
  {query.isPending?<p role="status" className="text-sm text-muted-foreground">Checking your private reflection…</p>:
  query.isError?<div role="status" className="flex flex-wrap items-center gap-3">
   <p className="text-sm text-muted-foreground">Your reflection could not be loaded.</p>
   <Button size="sm" variant="outline" onClick={()=>void query.refetch()}>Retry</Button>
  </div>:!editing?<div className="flex flex-wrap items-center justify-between gap-3">
   <div className="text-sm">
    {previous?<><strong>Perceived effort: {previous.perceived_effort}/10</strong>
     {previous.note&&<p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{previous.note}</p>}</>
     :<p className="text-muted-foreground">No reflection recorded for this workout.</p>}
   </div>
   <Button size="sm" variant="outline" className="min-h-10" onClick={()=>{
    setEffort(previous?String(previous.perceived_effort):"5");
    setNote(previous?.note??"");setEditing(true);setMessage("");
   }}>{previous?"Edit reflection":"Add reflection"}</Button>
  </div>:<form onSubmit={save} className="space-y-3">
   <div className="space-y-1.5">
    <label htmlFor="reflection-effort" className="block text-sm font-medium">Perceived effort (1 easy, 10 maximum)</label>
    <select id="reflection-effort" value={effort} onChange={e=>setEffort(e.target.value)}
     className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm">
     {Array.from({length:10},(_,i)=><option value={i+1} key={i+1}>{i+1}{i===0?" · Very easy":i===9?" · Maximum":""}</option>)}
    </select>
   </div>
   <div className="space-y-1.5">
    <label htmlFor="reflection-note" className="block text-sm font-medium">Private note (optional)</label>
    <textarea id="reflection-note" value={note} onChange={e=>setNote(e.target.value)} maxLength={500}
     rows={3} placeholder="How did the session feel? Anything worth remembering?"
     className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"/>
    <p className="text-xs text-muted-foreground">{note.length}/500 characters</p>
   </div>
   <div className="flex flex-wrap gap-2">
    <Button type="submit" disabled={saving}>{saving?"Saving…":"Save reflection"}</Button>
    <Button type="button" variant="outline" disabled={saving} onClick={()=>setEditing(false)}>Cancel</Button>
   </div>
  </form>}
  {message&&<p role="status" className="text-xs text-muted-foreground">{message}</p>}
  {previous&&!editing&&!query.isError&&<div className="space-y-3 border-t border-border pt-4">
   <p className="text-xs leading-relaxed text-muted-foreground">Optional: use your saved effort rating once in a private, on-demand training review. Your note is excluded, no AI model receives this reflection, and nothing changes in your plan.</p>
   <Button type="button" variant="outline" size="sm" className="min-h-10"
    disabled={reviewBusy} onClick={requestReview}>
    {reviewBusy?"Reviewing session…":"Review my effort and next steps"}
   </Button>
   {reviewError&&<p role="alert" className="text-xs text-destructive">{reviewError}</p>}
   {review&&<div role="status" className="space-y-3 rounded-lg border border-border bg-secondary/30 p-3">
    <h3 className="text-sm font-semibold">Your session review</h3>
    <p className="text-sm leading-relaxed">{review.observation}</p>
    {Array.isArray(review.recorded)&&review.recorded.length>0&&
      <p className="text-xs text-muted-foreground">Saved measurements: {review.recorded.join(" · ")}</p>}
    <p className="text-xs leading-relaxed text-muted-foreground">This is descriptive context, not a readiness assessment or a training prescription. Your saved reflection and training plan remain unchanged.</p>
    <Link to={`/plan?reflectionWorkout=${encodeURIComponent(workout.id)}`} className="inline-flex min-h-10 items-center text-sm font-semibold text-primary hover:underline">Open plan review</Link>
   </div>}
  </div>}
 </section>;
}
