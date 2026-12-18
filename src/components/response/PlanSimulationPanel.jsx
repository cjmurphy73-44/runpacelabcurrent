import React, { useEffect, useState } from "react";
import { base44 } from "@/api/base44Client";
import PlanSimulationCard from "./PlanSimulationCard";

// Loads the stored response assessment for the plan page. The simulation is only
// shown when a proposal actually changes a session, so the approval flow never
// displays a comparison that says nothing.
export default function PlanSimulationPanel({ athleteId }) {
  const [simulation, setSimulation] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!athleteId) return;
      try {
        const response = await base44.entities.IndividualResponse.filter(
          { athlete_id: athleteId },
          { sort: "-generated_at", limit: 1 },
        );
        const rows = Array.isArray(response) ? response : response?.items ?? [];
        let record = rows[0] ?? null;
        if (!record) {
          const built = await base44.functions.invoke("individualResponse", { athlete_id: athleteId });
          record = built?.data?.response ?? null;
        }
        if (!cancelled && record?.simulation_json) {
          try {
            setSimulation(JSON.parse(record.simulation_json));
          } catch {
            setSimulation(null);
          }
        }
      } catch {
        if (!cancelled) setSimulation(null);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [athleteId]);

  if (!simulation?.available || simulation.changes_applied < 1) return null;
  return (
    <div className="rounded-lg border bg-secondary/20 p-3">
      <PlanSimulationCard simulation={simulation} compact />
    </div>
  );
}