import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Infinity as InfinityIcon, Plus } from "lucide-react";

const DAY_MS = 86400000;

function daysUntil(isoDate) {
  if (typeof isoDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const target = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(target)) return null;
  const today = new Date().toISOString().slice(0, 10);
  return Math.round((target - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

/**
 * Open-ended plan control. A rolling plan has a fixed block length but no final end date, so
 * when the current block runs out the athlete adds the next one instead of being left with
 * an expired calendar.
 */
export default function OngoingPlanCard({ plan, onExtended }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const remaining = daysUntil(plan.end_date);
  const ended = remaining != null && remaining < 0;
  const dueSoon = remaining != null && remaining <= 14;

  const handleExtend = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await base44.functions.invoke("generateTrainingPlan", {
        action: "extend",
        plan_id: plan.id,
        athlete_id: plan.athlete_id,
      });
      if (!res.data?.training_plan) {
        setError(res.error || "The next block could not be added. Please try again.");
        return;
      }
      onExtended?.();
    } catch (e) {
      setError(e?.message || "The next block could not be added. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-sm font-heading">
          <InfinityIcon className="h-4 w-4 text-primary" aria-hidden="true" />
          Open-ended plan
          <Badge variant="secondary">Block {plan.block_index || 1}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          This plan has no final end date. It runs in blocks of {plan.block_weeks || "several"}{" "}
          weeks, and you add the next block when this one finishes.
        </p>
        <p className="text-xs text-muted-foreground">
          {ended
            ? `This block ended on ${plan.end_date}.`
            : dueSoon
              ? `This block ends on ${plan.end_date}, ${remaining} day${remaining === 1 ? "" : "s"} from now.`
              : `This block runs to ${plan.end_date}.`}
        </p>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <Button size="sm" onClick={handleExtend} disabled={busy}>
          <Plus className="mr-1 h-4 w-4" />
          {busy ? "Adding the next block..." : "Add next block"}
        </Button>
        <p className="text-xs text-muted-foreground">
          The next block is built from your current load and recovery, so it continues from where
          you actually are rather than restarting.
        </p>
      </CardContent>
    </Card>
  );
}