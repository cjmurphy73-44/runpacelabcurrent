import React, { useMemo } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Sparkles, Activity, AlertTriangle, CheckCircle2 } from "lucide-react";
import { useFitness } from "@/context/FitnessContext";
import { computeCoachBriefing } from "@/lib/coachBriefing";

const TONE = {
  positive: { Icon: CheckCircle2, color: "text-accent-emerald" },
  warning: { Icon: AlertTriangle, color: "text-accent-amber" },
  neutral: { Icon: Activity, color: "text-muted-foreground" },
};

export default function CoachMessageFeed({ messages = [] }) {
  const { workoutSessions, dailyMetrics, visibleRange } = useFitness();
  const briefing = useMemo(() => computeCoachBriefing(workoutSessions, dailyMetrics, { historyLimit: visibleRange }), [workoutSessions, dailyMetrics, visibleRange]);

  return (
    <Card className="self-start">
      <CardHeader>
        <CardTitle className="text-sm font-heading flex items-center gap-2">
          <Sparkles className="w-4 h-4" /> Recorded training observations
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {briefing.length === 0 && messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">No verified observations yet. Recording availability and coaching restrictions have not been established.</p>
        ) : (
          <>
            <div className="space-y-3">

              {briefing.map((u, i) => {
                const { Icon, color } = TONE[u.tone] || TONE.neutral;
                return (
                  <div key={i} className="border-b border-border last:border-0 pb-3 last:pb-0">
                    <div className="flex items-center gap-2 mb-1">
                      <Icon className={`w-3.5 h-3.5 ${color}`} />
                      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{u.title}</span>
                    </div>
                    <p className="text-sm">{u.text}</p>
                  </div>
                );
              })}
            </div>

            {messages.length > 0 && (
              <div className="max-h-80 overflow-y-auto pr-1 -mr-1 space-y-3 pt-1">
                <span className="sticky top-0 block bg-card text-xs font-medium uppercase tracking-wide text-muted-foreground">Historical AI notes (unverified)</span>\n                <p className="text-xs text-muted-foreground">Older notes may not reflect current injuries, data coverage or coaching restrictions. They are not medical advice or training clearance.</p>
                {messages.map((m) => (
                  <div key={m.id} className="border-b border-border last:border-0 pb-3 last:pb-0">
                    <Badge variant="outline" className="capitalize mb-1">{m.message_type.replace(/_/g, " ")}</Badge>
                    <p className="text-sm whitespace-pre-wrap">{m.content_text}</p>
                    {m.triggered_by_workout_session_id && (
                      <Link className="text-xs text-primary hover:underline" to={`/workouts/${m.triggered_by_workout_session_id}`}>
                        Review workout
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
