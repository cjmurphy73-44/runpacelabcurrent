import React,{useEffect,useState} from "react";
import {base44} from "@/api/base44Client";
import {Card,CardContent,CardHeader,CardTitle,CardDescription} from "@/components/ui/card";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Textarea} from "@/components/ui/textarea";
import {Checkbox} from "@/components/ui/checkbox";
const SYMPTOMS=[["cramps","Cramps"],["headache","Headache"],["fatigue","Fatigue"],["bloating","Bloating"],["mood_change","Mood changes"],["breast_tenderness","Breast tenderness"],["sleep_disruption","Sleep disruption"],["other","Other"]];
const localDay=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");};
const emptyEntry = () => ({
 date: localDay(), period_started: false, flow: "", symptoms: [],
 noSymptoms: false, symptom_severity: "", energy: "", notes: "",
});
export default function PrivateHealthJournal(){
 const [status,setStatus]=useState(null),[days,setDays]=useState([]),[insights,setInsights]=useState(null);
 const [form,setForm]=useState(emptyEntry),[ack,setAck]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [confirm,setConfirm]=useState("");
 const call=async(payload)=>{
   const response=await base44.functions.invoke("athleteHealthJournal",payload);
   if(!response?.data || response.data.error)throw new Error(response?.data?.error||"Private journal unavailable");
   return response.data;
 };
 const refresh=async()=>{
   const s=await call({action:"status"});setStatus(s);
   if(s.enabled||s.can_manage_existing){
     const r=await call({action:"list"});setDays(Array.isArray(r.entries)?r.entries:[]);
     if(s.enabled){
       try{const i=await call({action:"insights",reference_day:localDay()});setInsights(i);}catch{setInsights(null);}
     }else setInsights(null);
   }else{setDays([]);setInsights(null);}
 };
 useEffect(()=>{let mounted=true;const load=async()=>{try{
      const s=await call({action:"status"});if(!mounted)return;setStatus(s);
      if(s.enabled||s.can_manage_existing){
       const r=await call({action:"list"});if(mounted)setDays(Array.isArray(r.entries)?r.entries:[]);
       if(s.enabled){const i=await call({action:"insights",reference_day:localDay()});if(mounted)setInsights(i);}
      }
     }catch{if(mounted)setMessage("Private journal could not be loaded. Please retry.");}};
    load();return()=>{mounted=false;};},[]);
 const perform=async(fn)=>{
   setBusy(true);setMessage("");
   try{await fn();await refresh();}
   catch(e){setMessage(e?.message||"Operation could not be confirmed.");}
   finally{setBusy(false);}
 };
 const save=()=>perform(async()=>{
   const entry = {
     date: form.date,
     period_started: form.period_started,
     ...(form.noSymptoms || form.symptoms.length ? { symptoms: form.symptoms } : {}),
     ...(form.flow ? { flow: form.flow } : {}),
     ...(form.symptom_severity !== "" ? { symptom_severity: Number(form.symptom_severity) } : {}),
     ...(form.energy !== "" ? { energy: Number(form.energy) } : {}),
     notes: form.notes.trim().slice(0, 500),
   };
   await call({action:"save",entry});
   setMessage("Journal entry saved privately.");
 });
 const exportData=()=>perform(async()=>{
   const result=await call({action:"export"});
   if(result.complete!==true)throw Error("A complete export was not confirmed.");
   const data=JSON.stringify({version:result.version,entries:result.entries},null,2);
   const url=URL.createObjectURL(new Blob([data],{type:"application/json"}));
   try{const link=document.createElement("a");link.href=url;link.download="trainpacelab-private-health-journal.json";
     document.body.appendChild(link);link.click();link.remove();}
   finally{URL.revokeObjectURL(url);}
   setMessage("Private export prepared on this device. Keep the file secure.");
 });
 const erase=()=>perform(async()=>{
   if(confirm!=="DELETE")throw Error("Type DELETE to confirm.");
   const response=await call({action:"erase_all",confirm:"DELETE"});
   if(response.removed_from_active_journal!==true)throw Error("Active journal erasure not verified.");
   setConfirm("");setAck(false);
   setMessage("Active journal removed and consent withdrawn. Platform backups may retain recoverable copies under their retention policy.");
 });
 const deleteDay=(date)=>perform(async()=>{
   const response=await call({action:"delete_day",date});
   if(response.removed_from_active_journal!==true)throw Error("Day deletion was not verified.");
   setMessage("Day removed from active journal. Backup retention may apply.");
 });
 return <Card>
  <CardHeader><CardTitle className="text-lg">Private menstrual health journal</CardTitle>
   <CardDescription>Optional self-reported cycle, symptoms and energy notes. Only your authenticated athlete account can use this journal in the app; no coach, AI coach, training plan or marketing integration. It does not infer hormones, ovulation, fertility or training readiness.</CardDescription>
  </CardHeader>
  <CardContent className="space-y-5">
   {message&&<p role="status" className="text-sm text-muted-foreground">{message}</p>}
   {!status && (message
     ? <Button variant="outline" disabled={busy} onClick={() => perform(async () => {})}>Retry loading journal</Button>
     : <p className="text-sm text-muted-foreground">Checking private journal availability…</p>)}
   {status&&<p className="text-xs text-muted-foreground">{status.available?"Private journal available.":"New collection is not yet enabled."} Coaches and AI cannot access your entries. Stored data is not diagnostic information.</p>}
   {status?.available&&!status.enabled&&<section className="space-y-3">
     <label className="flex gap-2 items-start text-sm">
      <Checkbox checked={ack} onCheckedChange={v=>setAck(v===true)} aria-label="Consent to private menstrual health journal"/>
      <span>I choose to store optional sensitive health details. I understand I can export or remove my journal and withdraw consent. Removal from active storage does not guarantee immediate deletion from backups.</span>
     </label>
     <Button disabled={!ack||busy} onClick={()=>perform(async()=>{const r=await call({action:"enable",acknowledged:true});if(!r.enabled)throw Error("Consent could not be verified.");})}>Enable private journal</Button>
    </section>}
   {status?.enabled && <section className="space-y-2" aria-label="COROS cycle data access">
     <h3 className="text-sm font-medium">COROS cycle data</h3>
     <p className="text-xs text-muted-foreground">Check whether your COROS connection offers cycle data. This check does not read or import your entries.</p>
     <Button variant="outline" disabled={busy} onClick={async () => {
       setBusy(true);
       setMessage("");
       try {
         const result = await call({ action: "coros_access", acknowledged: true });
         const state = result.connection_state;
         setMessage(state === "tool_available"
           ? "COROS offers cycle data on this connection. Journal import is pending verification."
           : state === "reconnect_required"
             ? "Connect or reconnect COROS in Device settings."
             : "COROS did not offer the cycle data tool on this connection.");
       } catch {
         setMessage("COROS access could not be checked. Try again.");
       } finally {
         setBusy(false);
       }
     }}>Check COROS cycle data access</Button>
   </section>}
   {status?.enabled&&<section className="space-y-4" aria-label="Record private health observations">
     <div><Label htmlFor="health-date">Date</Label><Input id="health-date" type="date" value={form.date}
       onChange={e=>setForm(p=>({...p,date:e.target.value}))}/></div>
     <label className="flex gap-2 items-center text-sm">
       <Checkbox checked={form.period_started} onCheckedChange={v=>setForm(p=>({...p,period_started:v===true}))}/>
       Bleeding started on this day (self-reported)
     </label>
     <div><Label htmlFor="health-flow">Flow</Label><select id="health-flow" value={form.flow}
       className="w-full rounded-md border bg-background p-2 text-sm" onChange={e=>setForm(p=>({...p,flow:e.target.value}))}>
       <option value="">Skip flow</option>{["none","spotting","light","medium","heavy"].map(s=><option key={s} value={s}>{s}</option>)}
     </select></div>
     <fieldset className="space-y-2"><legend className="text-sm font-medium">Symptoms (optional)</legend>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{SYMPTOMS.map(([key,label])=><label key={key} className="flex gap-2 items-center text-xs">
       <Checkbox checked={form.symptoms.includes(key)} onCheckedChange={v=>setForm(p=>({...p,noSymptoms:false,symptoms:v===true?[...p.symptoms,key]:p.symptoms.filter(x=>x!==key)}))}/>{label}
      </label>)}</div>
      <label className="flex gap-2 items-center text-sm">
       <Checkbox checked={form.noSymptoms} onCheckedChange={value =>
         setForm(previous => ({ ...previous, noSymptoms: value === true, symptoms: [] }))} />
       No symptoms to report
      </label>
     </fieldset>
     <div className="grid grid-cols-2 gap-3">
      <div><Label htmlFor="severity">Symptom severity (optional, 0–4)</Label><Input id="severity" type="number" min="0" max="4" value={form.symptom_severity} onChange={e=>setForm(p=>({...p,symptom_severity:e.target.value}))}/></div>
      <div><Label htmlFor="energy">Energy (optional, 1–5)</Label><Input id="energy" type="number" min="1" max="5" value={form.energy} onChange={e=>setForm(p=>({...p,energy:e.target.value}))}/></div>
     </div>
     <div><Label htmlFor="health-notes">Private notes (optional, 500 characters)</Label><Textarea id="health-notes" maxLength={500} value={form.notes} onChange={e=>setForm(p=>({...p,notes:e.target.value}))}/></div>
     <Button disabled={busy||!form.date} onClick={save}>Save private observation</Button>
    </section>}
   {status?.enabled&&insights?.state==="self_reported_observations_only"&&<section aria-label="Private self-reported observations" className="rounded-md border p-3 space-y-1">
     <h3 className="text-sm font-medium">Your recorded observations · last 28 days</h3>
     <p className="text-sm">{insights.recorded_days_last_28d} days logged; {insights.unrecorded_days_last_28d} days unobserved.</p>
     <p className="text-xs">Bleeding starts logged: {insights.explicitly_recorded_period_starts_last_28d}.</p>
     {insights.energy_rated_days_last_28d > 0 && <p className="text-xs">
       Median energy: {insights.energy_median_if_recorded}/5 across {insights.energy_rated_days_last_28d} rated days.
     </p>}
     {insights.severity_rated_days_last_28d > 0 && <p className="text-xs">
       Median symptom severity: {insights.symptom_severity_median_if_recorded}/4 across {insights.severity_rated_days_last_28d} rated days.
     </p>}
     {insights.symptom_check_in_days_last_28d > 0 && <ul className="text-xs">
       {SYMPTOMS.filter(([key]) => insights.symptoms_by_recorded_day?.[key] > 0).map(([key, label]) =>
         <li key={key}>{label}: {insights.symptoms_by_recorded_day[key]} of {insights.symptom_check_in_days_last_28d} symptom check-ins.</li>
       )}
     </ul>}
     {insights.logged_start_spacing_last_90d?.gaps >= 2 && <p className="text-xs">
       Median gap between logged starts: {insights.logged_start_spacing_last_90d.median_days} days
       (based on {insights.logged_start_spacing_last_90d.gaps} gaps,
       range {insights.logged_start_spacing_last_90d.shortest_days}–{insights.logged_start_spacing_last_90d.longest_days} days).
       Missed starts can lengthen these gaps.
     </p>}
     <p className="text-xs text-muted-foreground">These observations describe your entries. They do not predict cycle phase or change your training plan.</p>
    </section>}
   {(status?.enabled||status?.can_manage_existing)&&<section className="space-y-3">
     <h3 className="text-sm font-medium">Your recent private entries</h3>
     {days.length===0?<p className="text-sm text-muted-foreground">No saved entries.</p>:<div className="space-y-2">{days.map(r=><div key={r.date} className="flex items-start justify-between gap-3 border rounded p-2 text-sm">
       <div><p className="font-medium">{r.date}</p><p className="text-xs text-muted-foreground">{r.flow||"No flow reported"} · Energy {r.energy??"not recorded"} · {(r.symptoms||[]).join(", ")||"No symptoms logged"}</p></div>
       <div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy||!status.enabled} onClick={()=>{setForm({date:r.date,period_started:r.period_started===true,flow:r.flow||"",symptoms:Array.isArray(r.symptoms)?r.symptoms:[],noSymptoms:Array.isArray(r.symptoms)&&r.symptoms.length===0,symptom_severity:r.symptom_severity??"",energy:r.energy??"",notes:r.notes||""});setMessage("Editing saved entry for "+r.date);}}>Edit</Button>
       <Button size="sm" variant="outline" disabled={busy} onClick={()=>deleteDay(r.date)}>Delete</Button></div>
     </div>)}</div>}
     <Button variant="outline" disabled={busy} onClick={exportData}>Export all private entries</Button>
     <div className="pt-3 border-t space-y-2">
       <p className="text-sm font-medium">Withdraw consent and remove your private journal</p>
       <p className="text-xs text-muted-foreground">This removes journal records from active storage and withdraws consent. Recoverable trash, version history or platform backups may remain according to retention rules.</p>
       <Label htmlFor="health-delete">Type DELETE to confirm</Label>
       <Input id="health-delete" value={confirm} autoComplete="off" onChange={e=>setConfirm(e.target.value)} placeholder="DELETE"/>
       <Button variant="destructive" disabled={busy||confirm!=="DELETE"} onClick={erase}>Remove journal and withdraw consent</Button>
     </div>
    </section>}
  </CardContent>
 </Card>;
}
