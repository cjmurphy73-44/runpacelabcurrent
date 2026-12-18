import React from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Trophy, Activity, HeartPulse, Infinity as InfinityIcon } from "lucide-react";

const MODES = [
  {
    id: "race_anchored",
    label: "Race plan",
    description: "Built backwards from your race dates, with a taper and race week.",
    Icon: Trophy,
  },
  {
    id: "general",
    label: "General training",
    description: "Regular scheduled training with no race. Steady progression you can repeat or extend.",
    Icon: Activity,
  },
  {
    id: "return_to_training",
    label: "Return from injury",
    description: "Graded walk/run ladder, easy effort only, volume held below your pre-injury baseline.",
    Icon: HeartPulse,
  },
];

export default function PlanModeSelector({ mode, onModeChange, rolling, onRollingChange }) {
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="What kind of plan" className="grid gap-2 sm:grid-cols-3">
        {MODES.map(({ id, label, description, Icon }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={mode === id}
            onClick={() => onModeChange(id)}
            className={`rounded-lg border p-3 text-left transition-colors ${
              mode === id ? "border-primary bg-accent" : "border-border hover:bg-accent/40"
            }`}
          >
            <Icon className="mb-1.5 h-4 w-4 text-primary" aria-hidden="true" />
            <p className="text-sm font-medium">{label}</p>
            <p className="mt-1 text-xs leading-snug text-muted-foreground">{description}</p>
          </button>
        ))}
      </div>

      <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
        <div className="min-w-0">
          <Label htmlFor="rolling-plan" className="flex items-center gap-1.5 text-sm">
            <InfinityIcon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Keep this plan open-ended
          </Label>
          <p className="mt-1 text-xs text-muted-foreground">
            The plan runs in blocks with no final end date. When a block finishes you add the
            next one and keep going, so you are never left without a plan.
          </p>
        </div>
        <Switch
          id="rolling-plan"
          checked={rolling}
          onCheckedChange={onRollingChange}
          className="mt-1 shrink-0"
        />
      </div>
    </div>
  );
}