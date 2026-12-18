import React, { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from "recharts";
import { useFitness } from "@/context/FitnessContext";
import moment from "moment";

export default function SleepEnergyCard() {
  const { biometricTelemetry } = useFitness();
  const data = useMemo(
    () => [...biometricTelemetry]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((r) => ({ date: moment(r.date).format("MMM D"), sleep_duration_hours: r.sleep_duration_hours, sleep_score: r.sleep_score })),
    [biometricTelemetry]
  );
  // Only days that carry a reading are charted. Drawing every day in the window put
  // a single point against an empty axis, which read as a broken chart rather than
  // as missing data.
  const sleepDays = data.filter((r) => typeof r.sleep_duration_hours === "number");
  const scoreDays = data.filter((r) => typeof r.sleep_score === "number");
  const latest = sleepDays[sleepDays.length - 1];

  return (
    <Card>
      <CardHeader><CardTitle className="text-sm font-heading">Sleep & Energy</CardTitle></CardHeader>
      <CardContent>
        {sleepDays.length === 0 ? (
          <p className="text-sm text-muted-foreground">No sleep data recorded in this window.</p>
        ) : sleepDays.length < 2 ? (
          <p className="text-sm text-muted-foreground">
            Sleep recorded on one day only ({latest.sleep_duration_hours}h on {latest.date}). Two or more readings are needed to chart a trend.
          </p>
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <ComposedChart data={data}>
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis yAxisId="left" tick={{ fontSize: 10 }} />
              <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fontSize: 10 }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar yAxisId="left" dataKey="sleep_duration_hours" name="Sleep (hrs)" fill="#3b82f6" barSize={12} />
              {scoreDays.length > 1 && (
                <Line yAxisId="right" type="monotone" dataKey="sleep_score" name="Sleep Score" stroke="#22c55e" dot={false} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
        {sleepDays.length >= 2 && sleepDays.length < data.length && (
          <p className="mt-2 text-xs text-muted-foreground">
            Sleep was recorded on {sleepDays.length} of {data.length} days in this window.
          </p>
        )}
      </CardContent>
    </Card>
  );
}