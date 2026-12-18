import { hasVerifiedStreams } from "./streamValidity";
import { recordingCoverage } from "./recordingCoverage";

// Channel-specific measured-time coverage. A dense power-only recording is
// valuable evidence, but it is not a valid heart-rate-zone recording.
export function measuredChannelCoverage(session, channel){
 if(!["heart_rate","power"].includes(channel) || !hasVerifiedStreams(session))return null;
 const points=session.streams;
 const duration=Number(session.duration_seconds)>0?Number(session.duration_seconds):
   Number(session.duration_minutes)>0?Number(session.duration_minutes)*60:0;
 if(!Number.isFinite(duration)||duration<=0)return null;
 let seconds=0;
 for(let i=1;i<points.length;i++){
  const previous=points[i-1],current=points[i];
  const dt=Number(current.time)-Number(previous.time);
  if(dt<=0||dt>5)continue;
  const value=current[channel];
  const measured=typeof value==="number"&&Number.isFinite(value)&&
    (channel==="heart_rate"?value>=30&&value<=250:value>=0&&value<=2500);
  if(measured)seconds+=dt;
 }
 return {seconds:Math.min(seconds,duration),
  percent:Math.min(100,Math.round(100*seconds/duration))};
}
export function hasVerifiedHrCoverage(session){
 const observed=measuredChannelCoverage(session,"heart_rate");
 return observed!==null&&observed.seconds>=60&&observed.seconds>=
  (Number(session.duration_seconds)>0?Number(session.duration_seconds):
    Number(session.duration_minutes)*60)*0.8;
}

export function describeWorkoutRecording(session,{archivedReadback=false}={}){
 if(!session||typeof session!=="object")return {state:"unavailable",label:"Recording unavailable",
  detail:"No recording or verified workout data is available."};
 const c=recordingCoverage(session);
 const hr=measuredChannelCoverage(session,"heart_rate");
 const power=measuredChannelCoverage(session,"power");
 const storedPowerCoverage=typeof session.power_coverage_pct==="number"&&
  Number.isFinite(session.power_coverage_pct)&&session.power_coverage_pct>=0&&session.power_coverage_pct<=100
   ? Math.round(session.power_coverage_pct):null;
 const powerPercent=power?.percent??storedPowerCoverage;
 const full=Boolean(c&&!c.partial&&hasVerifiedStreams(session));
 const archive=typeof session.original_recording_sha256==="string"&&
  /^[a-f0-9]{64}$/i.test(session.original_recording_sha256);
 const source=typeof session.source_provider==="string"?
  session.source_provider.toLowerCase():null;
 const label=archivedReadback?"Original recording verified for this session":
  full?"Dense inline recording available":
  c?"Inline recording has limited coverage":
  archive?"Original recording saved; readback not yet checked":
  storedPowerCoverage!==null&&session.sport==="cycling"?"Summary with power-channel coverage metadata":
  "Workout summary only";
 const notes=[];
 if(c)notes.push(`${c.percent}% elapsed-time coverage from ${c.sampleCount} saved samples`);
 if(hr)notes.push(`Recorded heart-rate coverage: ${hr.percent}%`);
 if(power)notes.push(`Recorded power coverage: ${power.percent}%`);
 else if(storedPowerCoverage!==null)notes.push(`Ingestion-reported power-channel coverage: ${storedPowerCoverage}% (original archive readback is a separate check)`);
 else if(session.sport==="cycling")notes.push("Power-channel coverage is unknown; average watts alone do not prove a recorded power stream.");
 if(!hr||!hasVerifiedHrCoverage(session))
  notes.push("HR zones need verified, sufficiently complete heart-rate samples");
 if(!archive&&!archivedReadback)
  notes.push(source==="coros"?"Original COROS file not verified in this view":
    "No independently verified original FIT/TCX file in this view");
 return {state:archivedReadback?"verified_original":full?"inline_usable":
   c?"partial_inline":archive?"archived_unverified":"summary_only",
  label,notes,elapsedCoverage:c?.percent??null,hrCoverage:hr?.percent??null,
  powerCoverage:powerPercent,powerCoverageSource:power?"inline_stream":storedPowerCoverage!==null?"ingestion_metadata":"unknown",
  hrZonesEligible:hasVerifiedHrCoverage(session),
  originalVerified:archivedReadback,hasArchiveReference:archive,
  originalRetentionUnverified:!archivedReadback};
}