import React, { useEffect, useState } from "react";
import { base44 } from "@/api/base44Client";
import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { interpretDailyLoadCurve } from "@/lib/dailyLoadCurvePresentation";

// Session-level impact on the fitness curve, read straight from the stored EWMA
// daily values: this training day's CTL/ATL/TSB versus the immediately preceding calendar day.
// No new maths, the numbers stay exactly what recalculateCTLATLTSB produced.
function Delta({ value, suffix = "" }) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  const rounded = Math.round(value * 10) / 10;
  const Icon = rounded > 0.5 ? TrendingUp : rounded < -0.5 ? TrendingDown : Minus;
  const tone = rounded > 0.5 ? "text-emerald-400" : rounded < -0.5 ? "text-rose-400" : "text-muted-foreground";
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-mono ${tone}`}>
      <Icon className="w-3 h-3" />
      {rounded > 0 ? "+" : ""}{rounded}{suffix}
    </span>
  );
}

function Tile({ label, value, delta, hint }) {
  return (
    <div className="rounded-lg border border-border/60 bg-secondary/40 p-2.5">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="font-mono text-lg font-semibold leading-tight">
        {value === null || value === undefined ? "—" : Math.round(value * 10) / 10}
      </p>
      <div className="flex items-center justify-between gap-2">
        <Delta value={delta} />
        {hint && <span className="text-[10px] text-muted-foreground">{hint}</span>}
      </div>
    </div>
  );
}

export default function WorkoutFitnessImpact({ workout, athleteId }) {
  const [state, setState] = useState({ loading: true, snapshot: null, error: false });

  useEffect(() => {
    if (!athleteId || !workout?.date) return;
    let cancelled = false;
    (async () => {
      try {
        // 30-day window ending at the session date: enough to find the previous
        // training day without a second round-trip.
        const rows = await base44.entities.DailyMetrics.filter(
          { athlete_id: athleteId, date: { $lte: workout.date } },
          "-date",
          30
        );
        const list=Array.isArray(rows)?rows:Array.isArray(rows?.items)?rows.items:null;
        const snapshot=interpretDailyLoadCurve(list,athleteId,workout.date);
        if (!cancelled) setState({ loading: false, snapshot, error:false });
      } catch {
        if (!cancelled) setState({ loading: false, snapshot:null, error:true });
      }
    })();
    return () => { cancelled = true; };
  }, [athleteId, workout?.date]);

  const { loading, snapshot, error } = state;
  if (loading) {
    return <div className="h-20 rounded-lg border border-border/60 bg-secondary/30 animate-pulse" />;
  }
  if (error || snapshot?.state === "unavailable") return <p role="status" className="text-xs text-muted-foreground">
    This day’s modelled training load could not be verified. No zero or recovery conclusion has been inferred.
  </p>;
  if (!snapshot || snapshot.state!=="available") return <p role="status" className="text-xs text-muted-foreground">
    Modelled training load has not been calculated for this day.
  </p>;
  const {current,previous}=snapshot;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-semibold text-muted-foreground">Modelled training load</h4>
        <span className="text-[10px] text-muted-foreground">this day vs. preceding day only</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Chronic load · CTL" value={current.calculated_ctl} delta={current.calculated_ctl != null && previous?.calculated_ctl != null ? current.calculated_ctl - previous.calculated_ctl : null} />
        <Tile label="Acute load · ATL" value={current.calculated_atl} delta={current.calculated_atl != null && previous?.calculated_atl != null ? current.calculated_atl - previous.calculated_atl : null} />
        <Tile label="Training balance · TSB" value={current.calculated_tsb} delta={null} hint="CTL − ATL" />
      </div>
      <p className="text-xs text-muted-foreground">CTL, ATL and TSB are mathematical summaries of saved training load, not measured fitness, recovery or the isolated effect of this workout.</p>
      {!previous && <p role="status" className="text-xs text-muted-foreground">No previous-day baseline is available. Daily changes are hidden rather than compared with an older record.</p>}
    </div>
  );
}