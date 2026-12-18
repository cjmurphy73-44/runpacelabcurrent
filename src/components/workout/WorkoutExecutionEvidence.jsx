import React from "react";
import { Card, CardContent } from "@/components/ui/card";
import SectionHeading from "@/components/layout/SectionHeading";
import WorkoutZonePanel from "@/components/workout/WorkoutZonePanel";
import { AuditBadge } from "@/components/ui/AuditBadge";
import { aerobicDecouplingInterpretation, efficiencyFactorInterpretation } from "@/lib/workoutInterpretation";
import { Gauge, Layers, TrendingDown } from "lucide-react";

// How the session was executed, from recorded evidence only. The zone panel
// refuses a distribution without a verified heart-rate stream, and efficiency
// or decoupling are shown only when the stored values are usable.
export default function WorkoutExecutionEvidence({ workout, athlete, originalAnalysis }) {
  const efficiency = Number(workout?.efficiency_factor);
  const hasEfficiency = workout?.efficiency_factor != null && Number.isFinite(efficiency) && efficiency > 0;
  const decoupling = Number(workout?.aerobic_decoupling);
  const hasDecoupling = workout?.aerobic_decoupling != null && Number.isFinite(decoupling);
  const laps = Array.isArray(workout?.laps) ? workout.laps : [];
  const efficiencyNote = efficiencyFactorInterpretation(workout?.efficiency_factor, workout?.sport);
  const decouplingNote = aerobicDecouplingInterpretation(workout?.aerobic_decoupling);

  return (
    <section className="space-y-4" aria-labelledby="execution-evidence-title">
      <SectionHeading
        title="Execution evidence"
        description="How this session was actually executed, from the recorded samples."
        icon={Gauge}
        action={(hasEfficiency || hasDecoupling) ? <AuditBadge metric="decoupling" /> : null}
      />
      <Card>
        <CardContent className="space-y-4 pt-6">
          <WorkoutZonePanel workout={workout} athlete={athlete} originalAnalysis={originalAnalysis} showImport={false} />

          {(hasEfficiency || hasDecoupling) && (
            <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
              {hasEfficiency && (
                <div className="space-y-1">
                  <div className="text-xs text-muted-foreground">Efficiency factor</div>
                  <div className="text-lg font-heading font-semibold tabular-nums">{efficiency.toFixed(2)}</div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {efficiencyNote || "Recorded for this session."}
                  </p>
                </div>
              )}
              {hasDecoupling && (
                <div className="space-y-1">
                  <div className="text-xs text-muted-foreground">Aerobic decoupling (Pa:HR)</div>
                  <div className="text-lg font-heading font-semibold tabular-nums">{decoupling.toFixed(1)}%</div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {decouplingNote || "Below the 5% threshold used for interpretation, so it is not read as drift."}
                  </p>
                </div>
              )}
            </div>
          )}

          {laps.length > 0 && (
            <p className="flex items-start gap-1.5 border-t border-border pt-4 text-xs text-muted-foreground">
              <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{laps.length} recorded lap{laps.length === 1 ? "" : "s"}. The full split table is listed below.</span>
            </p>
          )}
          {(hasEfficiency || hasDecoupling) && (
            <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
              <TrendingDown className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Both metrics describe this session only. They do not establish a change in fitness.</span>
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}