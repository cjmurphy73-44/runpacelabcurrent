import React from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

export default function ReturnToTrainingFields({ value, onChange }) {
  const set = (patch) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div>
        <p className="text-sm font-medium">Return-to-training context</p>
        <p className="mt-1 text-xs text-muted-foreground">
          This shapes a graded block. It opens well below your pre-injury volume, holds for two
          weeks, caps effort to easy for the first four, and never exceeds the volume you held
          before the injury.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label className="text-xs" htmlFor="return-area">Injury or area</Label>
          <Input
            id="return-area"
            value={value.area}
            onChange={(e) => set({ area: e.target.value })}
            placeholder="Achilles, left"
          />
        </div>
        <div>
          <Label className="text-xs" htmlFor="return-symptom-date">Last day with symptoms</Label>
          <Input
            id="return-symptom-date"
            type="date"
            value={value.last_symptom_date}
            onChange={(e) => set({ last_symptom_date: e.target.value })}
          />
        </div>
      </div>

      <div>
        <Label className="text-xs">Cleared to return to running?</Label>
        <Select value={value.cleared_to_run} onValueChange={(v) => set({ cleared_to_run: v })}>
          <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="yes">Yes, a clinician has cleared me</SelectItem>
            <SelectItem value="no">No, or not yet</SelectItem>
            <SelectItem value="unsure">Not sure</SelectItem>
          </SelectContent>
        </Select>
        {value.cleared_to_run !== "yes" && (
          <p className="mt-1.5 text-xs text-muted-foreground">
            Without clearance the block prescribes no running at all: walking, cross-training
            and strength only.
          </p>
        )}
      </div>
    </div>
  );
}