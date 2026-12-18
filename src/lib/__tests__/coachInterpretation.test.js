import { describe, it, expect } from "vitest";
import { presentCoachInterpretation } from "../coachInterpretation";

describe("coach reading presentation", () => {
  it("keeps the verdict, evidence and next-step basis of a structured reading", () => {
    const model = presentCoachInterpretation({
      status: "complete",
      verdict: "A steady aerobic run at an even effort.",
      went_well: ["Average HR held at 142 bpm."],
      attention: ["No cadence data was recorded."],
      next_steps: [{
        action: "Repeat a similar easy run this week.",
        basis: "Average HR 142 bpm over 40 min",
        kind: "observation",
      }],
      intensity: "easy",
    });
    expect(model.state).toBe("structured");
    expect(model.verdict).toContain("steady aerobic run");
    expect(model.wentWell).toHaveLength(1);
    expect(model.attention).toHaveLength(1);
    expect(model.nextSteps[0]).toMatchObject({ kind: "observation", basis: "Average HR 142 bpm over 40 min" });
  });

  it("labels an inference and caps next steps at two", () => {
    const model = presentCoachInterpretation({
      verdict: "Verdict",
      next_steps: [
        { action: "Step one", basis: "Basis one", kind: "inference" },
        { action: "Step two", basis: "Basis two" },
        { action: "Step three", basis: "Basis three" },
        { basis: "No action, dropped" },
      ],
    });
    expect(model.nextSteps).toHaveLength(2);
    expect(model.nextSteps[0].kind).toBe("inference");
    expect(model.nextSteps[1].kind).toBeNull();
  });

  it("falls back to saved prose and highlights for older insights", () => {
    const model = presentCoachInterpretation({
      status: "complete",
      feedback: "Previously saved coaching prose.",
      highlights: ["Kept the effort even", 42, ""],
    });
    expect(model.state).toBe("legacy");
    expect(model.text).toBe("Previously saved coaching prose.");
    expect(model.highlights).toEqual(["Kept the effort even"]);
  });

  it("reports a failed generation with its message", () => {
    expect(presentCoachInterpretation({ status: "failed", feedback: "Try again." }))
      .toMatchObject({ state: "failed", message: "Try again." });
  });

  it("is empty when there is nothing to show", () => {
    expect(presentCoachInterpretation(null).state).toBe("empty");
    expect(presentCoachInterpretation({ status: "complete" }).state).toBe("empty");
  });
});