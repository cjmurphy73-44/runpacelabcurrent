import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { SPORT_OPTIONS } from "@/lib/sportCatalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { UploadCloud } from "lucide-react";

// Local-calendar YYYY-MM-DD. Date.toISOString() is UTC, so a morning upload in
// UTC+10 (Brisbane) would otherwise default to the previous day.
function todayLocalISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function WorkoutUpload({ athleteId, onUploaded }) {
  const [file, setFile] = useState(null);
  const [sport, setSport] = useState("running");
  const [date, setDate] = useState(todayLocalISO());
  const [status, setStatus] = useState(null);
  const [uploading, setUploading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setStatus(null);
    try {
      // Recordings are personal athlete data: stored privately, never as a public link.
      const { file_uri } = await base44.integrations.Core.UploadPrivateFile({ file });
      const res = await base44.functions.invoke("ingestWorkoutFile", {
        athlete_id: athleteId,
        file_uri,
        file_name: file.name,
        sport,
        date,
      });
      if (!res.data?.success || res.data?.error) {
        setStatus({ type: "error", message: res.data?.error || "Import was not confirmed." });
      } else {
        const archived = res.data.original_recording_archive;
        const note = archived === "verified"
          ? " Original recording saved and verified in full."
          : archived === "unavailable"
            ? " Full original recording was not archived; use the saved file reference or attach the original in Workout Detail."
            : "";
        setStatus({ type: archived === "unavailable" ? "warning" : "success",
          message: `Workout imported.${note}` });
        setFile(null);
        onUploaded();
      }
    } catch (err) {
      setStatus({ type: "error", message: err.message });
    }
    setUploading(false);
  };

  return (
    <Card>
      <CardHeader><CardTitle className="text-sm font-heading flex items-center gap-2"><UploadCloud className="w-4 h-4" /> Upload workout</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <Label>File (.fit, .tcx or .csv)</Label>
            <Input type="file" accept=".fit,.tcx,.csv,application/vnd.ant.fit,application/octet-stream,application/xml,text/xml" onChange={(e) => setFile(e.target.files?.[0] || null)} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Sport</Label>
              <Select value={sport} onValueChange={setSport}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SPORT_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Date</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} max={todayLocalISO()} required />
            </div>
          </div>
          <Button type="submit" disabled={uploading || !file} className="w-full">
            {uploading ? "Processing..." : "Upload"}
          </Button>
          {status && (
            <p role="status" className={`text-sm ${status.type === "error" ? "text-destructive" : status.type === "warning" ? "text-amber-700 dark:text-amber-400" : "text-success"}`}>{status.message}</p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}