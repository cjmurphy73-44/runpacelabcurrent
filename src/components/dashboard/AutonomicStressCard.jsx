import React, { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LineChart, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from "recharts";
import { useFitness } from "@/context/FitnessContext";
import moment from "moment";

function buildSeries(biometricTelemetry) {
  const sorted = [...biometricTelemetry].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map((r, idx) => {
    const window = sorted.slice(Math.max(0, idx - 6), idx + 1).map((w) => w.hrv_ms).filter((v) => typeof v === "number");
    // A baseline needs at least three readings. Averaging one reading produced a
    // second line identical to the first, which implied a comparison that did not exist.
    const rollingAvg = window.length >= 3 ? window.reduce((a, b) => a + b, 0) / window.length : null;
    return { date: moment(r.date).format("MMM D"), hrv_ms: r.hrv_ms, rolling_baseline: rollingAvg ? Math.round(rollingAvg * 10) / 10 : null };
  });
}

export default function AutonomicStressCard() {
  const { biometricTelemetry } = useFitness();
  const data = useMemo(() => buildSeries(biometricTelemetry), [biometricTelemetry]);
  const hrvDays = data.filter((r) => typeof r.hrv_ms === "number");

  return (
    <Card>
      <CardHeader><CardTitle className="text-sm font-heading">Autonomic Stress (HRV)</CardTitle></CardHeader>
      <CardContent>
        {hrvDays.length === 0 ? (
          <p className="text-sm text-muted-foreground">No HRV data recorded in this window.</p>
        ) : hrvDays.length < 2 ? (
          <p className="text-sm text-muted-foreground">
            HRV recorded on one day only ({hrvDays[0].hrv_ms} ms on {hrvDays[0].date}). Two or more readings are needed to show a baseline.
          </p>
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={data}>
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Line type="monotone" dataKey="hrv_ms" name="HRV" stroke="#3b82f6" dot={false} />
              <Line type="monotone" dataKey="rolling_baseline" name="7-day Baseline" stroke="#94a3b8" strokeDasharray="4 4" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        )}
        {hrvDays.length >= 2 && hrvDays.length < data.length && (
          <p className="mt-2 text-xs text-muted-foreground">
            HRV was recorded on {hrvDays.length} of {data.length} days in this window.
          </p>
        )}
      </CardContent>
    </Card>
  );
}