import React, { useState, useRef } from "react";
import {workoutLoadPresentation} from "@/lib/workoutLoadPresentation";
import {validHistoryDay} from "@/lib/workoutHistoryUtility";
import { base44 } from "@/api/base44Client";
import { saveManualWorkout } from "@/services/manualWorkout";
import { SPORT_OPTIONS } from "@/lib/sportCatalog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { useToast } from "@/components/ui/use-toast";
import { UploadCloud, Check, Download } from "lucide-react";

// Multi-step workout log wizard (replaces the flat ManualWorkoutModal):
//  Step 1, basic details (title, date, sport)
//  Step 2, metrics (duration, distance, RPE) + optional file dropzone
//  Step 3, summary preview + confirm → save → success state w/ download

const SPORTS = SPORT_OPTIONS;

function todayLocalISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export default function WorkoutLogWizard({ open, onClose, athleteId, onSaved }) {
  const { toast } = useToast();
  const [step, setStep] = useState(1);
  const submitting=useRef(false);
  const [date, setDate] = useState(todayLocalISO());
  const [sport, setSport] = useState("running");
  const [duration, setDuration] = useState(30);
  const [distance, setDistance] = useState("");
  const [rpe, setRpe] = useState(5);
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);

  const reset = () => {
    setStep(1);
    setDate(todayLocalISO());
    setSport("running");
    setDuration(30);
    setDistance("");
    setRpe(5);
    setFile(null);
    setSaved(null);
  };

  const dur = Math.max(0, Number(duration) || 0);
  const dist = Number(distance) || 0;

  const step1Valid = validHistoryDay(date)&&date<=todayLocalISO()&&SPORTS.some(s=>s.value===sport);
  const step2Valid = file ? true : Number.isFinite(Number(duration))&&dur>=1/60&&dur<=1440&&
    (distance===""||(Number.isFinite(Number(distance))&&Number(distance)>=0))&&
    Number.isInteger(Number(rpe))&&Number(rpe)>=1&&Number(rpe)<=10;

  const close = () => {
    if (!saving) {
      if(saved)reset();
      onClose?.();
    }
  };

  const handleConfirm = async () => {
    if(submitting.current||!step1Valid||!step2Valid||!athleteId)return;
    submitting.current=true;
    setSaving(true);
    try {
      let result;
      let refreshFailed = false;
      let recordingArchiveState = null;
      if (file) {
        // Recordings are personal athlete data: stored privately, never as a public link.
        const { file_uri } = await base44.integrations.Core.UploadPrivateFile({ file });
        const res = await base44.functions.invoke("ingestWorkoutFile", {
          athlete_id: athleteId,
          file_uri,
          file_name: file.name,
          sport,
          date,
        });
        result = res.data;
        recordingArchiveState = result?.original_recording_archive || null;
        refreshFailed = result?.training_load_refreshed === false;
        if (!result?.success) throw new Error(result?.error || "Import was not confirmed.");
        result = result.workout_session ?? (result.workout_session_id
          ? await base44.entities.WorkoutSession.get(result.workout_session_id).catch(() => null)
          : null);
      } else {
        const savedWorkout = await saveManualWorkout({
          athlete_id: athleteId, date, sport, duration_minutes: dur,
          distance_km: distance === "" ? undefined : Number(distance), rpe: Number(rpe),
        });
        result = savedWorkout.workout_session;
        refreshFailed = !savedWorkout.training_load_refreshed;
      }
      if(!result?.id||result.athlete_id!==athleteId)throw new Error("Save not verified");
      const load=workoutLoadPresentation(result);
      setSaved({
        date,
        sport,
        duration: result?.duration_minutes,
        distance: file ? result?.distance_km : dist,
        load: load.amount,
        loadLabel: load.label,
        file: file?.name,
      });
      const archiveMessage = recordingArchiveState === "verified"
        ? "Full original recording archived and verified."
        : recordingArchiveState === "unavailable"
          ? "Workout saved, but its full original could not be archived. Review the recording in Workout Detail."
          : null;
      toast({ title: "Workout saved", description: [archiveMessage,
        refreshFailed ? "Training load could not be refreshed yet." : null].filter(Boolean).join(" ") || undefined });
      onSaved?.();
    } catch {
      toast({
        title: "Could not save workout",
        description: "The save could not be confirmed. Check workout history before retrying. Your draft is retained in this screen.",
        variant: "destructive",
      });
    } finally {
      submitting.current=false;
      setSaving(false);
    }
  };

  const downloadSummary = () => {
    const lines = [
      "TrainPaceLab, Workout Summary",
      "================================",
      `Date:     ${saved.date}`,
      `Sport:    ${saved.sport}`,
      saved.duration != null ? `Duration: ${saved.duration} min` : null,
      saved.distance ? `Distance: ${saved.distance} km` : null,
      `Load:     ${saved.load} (${saved.loadLabel})`,
      saved.file ? `File:     ${saved.file}` : "File:     (manual entry)",
      "",
      `Logged at ${new Date().toLocaleString()}`,
    ]
      .filter(Boolean)
      .join("\n");
    const blob = new Blob([lines], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `workout-${saved.date}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const Steps = () => (
    <div className="flex items-center gap-2 mb-4">
      {[1, 2, 3].map((s) => (
        <div key={s} className="flex items-center gap-2 flex-1">
          <div
            className={`h-7 w-7 rounded-full flex items-center justify-center text-xs font-bold ${
              step >= s
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground"
            }`}
          >
            {s}
          </div>
          {s < 3 && <div className={`h-0.5 flex-1 ${step > s ? "bg-primary" : "bg-muted"}`} />}
        </div>
      ))}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{saved ? "Workout logged" : "Log a workout"}</DialogTitle>
          <DialogDescription>
            {saved
              ? "Your session has been saved."
              : "Enter your session, check the details, then save. Closing preserves the draft on this page; leaving the page does not."}
          </DialogDescription>
        </DialogHeader>

        {saved ? (
          <div className="space-y-4">
            <div className="flex items-center justify-center py-4">
              <Check className="w-12 h-12 text-emerald-500" />
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <div className="text-xs text-muted-foreground">Date</div>
                <div className="tabular-nums">{saved.date}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Sport</div>
                <div className="capitalize">{saved.sport}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Duration</div>
                <div className="tabular-nums">{saved.duration == null ? "—" : `${saved.duration} min`}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">{saved.loadLabel}</div>
                <div className="tabular-nums">{saved.load}</div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={downloadSummary}>
                <Download className="w-4 h-4" />
                Download summary
              </Button>
              <Button onClick={close}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <>
            <Steps />
            {step === 1 && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="w-date">Date</Label>
                    <Input
                      id="w-date"
                      type="date"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      max={todayLocalISO()}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="w-sport">Sport</Label>
                    <Select value={sport} onValueChange={setSport}>
                      <SelectTrigger id="w-sport">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SPORTS.map((s) => (
                          <SelectItem key={s.value} value={s.value}>
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            )}
            {step === 2 && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="w-dur">Duration (min)</Label>
                    <Input
                      id="w-dur"
                      type="number"
                      min={1}
                      value={duration}
                      onChange={(e) => setDuration(e.target.value)}
                      disabled={!!file}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="w-dist">Distance (km)</Label>
                    <Input
                      id="w-dist"
                      type="number"
                      min={0}
                      step="0.01"
                      placeholder="optional"
                      value={distance}
                      onChange={(e) => setDistance(e.target.value)}
                      disabled={!!file}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="w-rpe">Perceived effort (RPE 1–10): {rpe}</Label>
                  <input
                    id="w-rpe"
                    type="range"
                    min={1}
                    max={10}
                    value={rpe}
                    onChange={(e) => setRpe(Number(e.target.value))}
                    className="w-full accent-[hsl(var(--primary))]"
                    disabled={!!file}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Workout file (optional)</Label>
                  <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-border rounded-md py-6 cursor-pointer hover:bg-accent transition-colors">
                    <UploadCloud className="w-6 h-6 text-muted-foreground" />
                    <span className="text-sm text-muted-foreground">
                      {file ? file.name : "Drop or click, .fit / .csv"}
                    </span>
                    <input
                      type="file"
                      accept=".fit,.csv"
                      className="hidden"
                      onChange={(e) => setFile(e.target.files?.[0] || null)}
                    />
                  </label>
                  {file && (
                    <p className="text-xs text-muted-foreground">
                      File parsed server-side, duration/distance auto-detected.
                    </p>
                  )}
                </div>
              </div>
            )}
            {step === 3 && (
              <div className="space-y-3">
                <div className="rounded-md border border-border divide-y divide-border">
                  <Row k="Date" v={date} mono />
                  <Row k="Sport" v={SPORTS.find((s) => s.value === sport)?.label} />
                  <Row k="Duration" v={file ? "from file" : `${dur} min`} mono={!file} />
                  <Row k="Distance" v={file?"from file":distance!==""?`${dist} km`:"Not supplied"} mono />
                  <Row k="RPE" v={file?"Not entered":`${rpe}`} mono />
                  <Row k="File" v={file?.name ?? "manual entry"} />
                  <Row k="Training load" v="Calculated after save" />
                </div>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={saving} onClick={reset}>Discard draft</Button>
              {step > 1 && (
                <Button variant="ghost" onClick={() => setStep((s) => s - 1)} disabled={saving}>
                  Back
                </Button>
              )}
              {step < 3 ? (
                <Button
                  onClick={() => setStep((s) => s + 1)}
                  disabled={(step === 1 && !step1Valid) || (step === 2 && !step2Valid)}
                >
                  Continue
                </Button>
              ) : (
                <Button onClick={handleConfirm} disabled={saving}>
                  {saving ? "Saving…" : "Confirm & save"}
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ k, v, mono }) {
  return (
    <div className="flex items-center justify-between px-3 py-2 text-sm">
      <span className="text-muted-foreground">{k}</span>
      <span className={mono ? "tabular-nums font-medium" : "font-medium"}>{v}</span>
    </div>
  );
}