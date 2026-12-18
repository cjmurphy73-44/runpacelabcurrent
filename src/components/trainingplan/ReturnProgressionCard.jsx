import React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

/**
 * The graded walk/run ladder of a return-to-training block. The athlete needs to see the
 * exact structure for each week, and the rule for when to advance, without reading the
 * whole plan.
 */
export default function ReturnProgressionCard({ plan, holdActive = false }) {
  const rows = Array.isArray(plan?.return_progression) ? plan.return_progression : [];
  if (rows.length === 0) return null;

  const byWeek = new Map((plan.macrocycle || []).map((w) => [w.week_number, w]));
  const today = new Date().toISOString().slice(0, 10);
  const currentWeek = rows.find((row) => {
    const week = byWeek.get(row.week_number);
    return week && today >= week.start_date && today <= week.end_date;
  })?.week_number;

  const runningCleared = plan?.return_context?.cleared_to_run === true;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-heading">Return progression</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Advance one stage only after a week with no increase in symptoms, during the session or
          in the 24 hours after it. If symptoms rise, repeat the same stage rather than moving on.
        </p>
        {!runningCleared && (
          <p role="status" className="rounded-md border border-warning/30 bg-warning/10 p-2.5 text-xs font-medium">
            No running is prescribed in this block because a return to running has not been
            cleared. Sessions use walking, cross-training and strength.
          </p>
        )}
        <ol className="space-y-1.5">
          {rows.map((row) => {
            const week = byWeek.get(row.week_number);
            const isNow = row.week_number === currentWeek;
            return (
              <li
                key={row.week_number}
                className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md border px-2.5 py-2 text-sm ${
                  isNow ? "border-primary bg-accent" : "border-border"
                }`}
              >
                <span className="text-xs font-semibold text-muted-foreground">W{row.week_number}</span>
                <span className={holdActive ? "opacity-60" : ""}>{row.label}</span>
                {week && (
                  <span className="ml-auto text-xs text-muted-foreground">
                    {week.start_date} to {week.end_date}
                  </span>
                )}
                {isNow && <Badge variant="secondary" className="text-[10px]">This week</Badge>}
              </li>
            );
          })}
        </ol>
        <p className="text-xs text-muted-foreground">
          A return progression is guidance, not a clearance to train. Stop and seek advice if
          pain increases, if you limp, or if symptoms settle only to return at the same stage.
        </p>
      </CardContent>
    </Card>
  );
}