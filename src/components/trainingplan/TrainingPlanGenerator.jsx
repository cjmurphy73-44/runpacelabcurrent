import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Plus, Trash2 } from "lucide-react";
import PlanReadinessPanel from "@/components/trainingplan/PlanReadinessPanel";
import PlanModeSelector from "@/components/trainingplan/PlanModeSelector";
import ReturnToTrainingFields from "@/components/trainingplan/ReturnToTrainingFields";

const EMPTY_GOAL = { name: "", date: "", distance: "", target_time: "" };
const EMPTY_RETURN = { area: "", last_symptom_date: "", cleared_to_run: "no" };

export default function TrainingPlanGenerator({ athleteId, athlete, onAthleteUpdated, onGenerated }) {
  const [mode, setMode] = useState("race_anchored");
  const [rolling, setRolling] = useState(false);
  const [raceGoals, setRaceGoals] = useState([{ ...EMPTY_GOAL }]);
  const [longTermGoal, setLongTermGoal] = useState("");
  const [returnContext, setReturnContext] = useState({
    ...EMPTY_RETURN,
    area: athlete?.injury_history || "",
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const updateGoal = (idx, field, value) => {
    setRaceGoals((prev) => prev.map((g, i) => (i === idx ? { ...g, [field]: value } : g)));
  };

  const handleGenerate = async () => {
    setError(null);
    const cleanGoals = mode === "race_anchored"
      ? raceGoals.filter((g) => g.name && g.date)
      : [];
    if (mode === "race_anchored" && cleanGoals.length === 0) {
      setError("Add at least one race with a date, or switch to General training.");
      return;
    }

    setLoading(true);
    try {
      const payload = {
        athlete_id: athleteId,
        plan_mode: mode,
        rolling,
        long_term_goal: longTermGoal,
      };
      if (mode === "race_anchored") payload.race_goals = cleanGoals;
      if (mode === "return_to_training") {
        payload.return_context = {
          area: returnContext.area,
          last_symptom_date: returnContext.last_symptom_date,
          cleared_to_run: returnContext.cleared_to_run === "yes",
        };
      }

      const res = await base44.functions.invoke("generateTrainingPlan", payload);
      if (res.data?.training_plan) {
        try {
          base44.analytics.track({
            eventName: "plan_generated",
            properties: { race_goals: cleanGoals.length, plan_mode: mode, rolling },
          });
        } catch {}
        onGenerated(res.data.training_plan, res.data.evidence_summary, res.data.periodization);
      } else {
        setError(res.error || "Plan generation failed. Please try again.");
      }
    } catch (e) {
      setError(e?.message || "Plan generation failed. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <PlanReadinessPanel athlete={athlete} onSaved={onAthleteUpdated} />
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-heading">Generate Your Training Plan</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Pick what you are planning for. Every plan is built on your physiology and your own
            recorded load, whether or not there is a race on the calendar.
          </p>

          <PlanModeSelector
            mode={mode}
            onModeChange={setMode}
            rolling={rolling}
            onRollingChange={setRolling}
          />

          {mode === "return_to_training" && (
            <ReturnToTrainingFields value={returnContext} onChange={setReturnContext} />
          )}

          {mode === "race_anchored" && (
            <>
              {raceGoals.map((goal, idx) => (
                <div key={idx} className="grid grid-cols-1 gap-2 border-b border-border pb-3 sm:grid-cols-5 sm:items-end">
                  <div className="sm:col-span-2">
                    <Label className="text-xs">Race name</Label>
                    <Input value={goal.name} onChange={(e) => updateGoal(idx, "name", e.target.value)} placeholder="Sunny Coast 10K" />
                  </div>
                  <div>
                    <Label className="text-xs">Date</Label>
                    <Input type="date" value={goal.date} onChange={(e) => updateGoal(idx, "date", e.target.value)} />
                  </div>
                  <div>
                    <Label className="text-xs">Distance</Label>
                    <Input value={goal.distance} onChange={(e) => updateGoal(idx, "distance", e.target.value)} placeholder="10K" />
                  </div>
                  <div className="flex gap-2">
                    <div className="flex-1">
                      <Label className="text-xs">Target time</Label>
                      <Input value={goal.target_time} onChange={(e) => updateGoal(idx, "target_time", e.target.value)} placeholder="42:00" />
                    </div>
                    {raceGoals.length > 1 && (
                      <Button variant="ghost" size="icon" onClick={() => setRaceGoals((prev) => prev.filter((_, i) => i !== idx))}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={() => setRaceGoals((prev) => [...prev, { ...EMPTY_GOAL }])}>
                <Plus className="mr-1 h-4 w-4" /> Add another race
              </Button>
            </>
          )}

          <div>
            <Label className="text-xs">Long-term goal (optional)</Label>
            <Input
              value={longTermGoal}
              onChange={(e) => setLongTermGoal(e.target.value)}
              placeholder="Sub-17:00 5K by early 2027"
            />
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <Button onClick={handleGenerate} disabled={loading} className="w-full">
            {loading ? "Building your plan..." : "Generate Training Plan"}
          </Button>

          <p className="text-xs text-muted-foreground">
            {mode === "return_to_training"
              ? "A return block is a graded progression, not a clearance to train. Progress one stage at a time and stop if symptoms increase."
              : mode === "general"
                ? "No race needed. This block builds regular training you can repeat or keep extending."
                : "A race is optional, switch to General training to plan without one."}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}