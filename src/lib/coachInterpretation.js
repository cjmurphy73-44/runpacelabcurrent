// Presentation of the coach reading. Structured fields are used when the model
// returned them; older saved insights fall back to their prose and highlights.
// Every next step must carry the evidence it rests on, and is labelled as a
// direct observation or an inference drawn from the evidence.
const text = (value, max = 400) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

const list = (value, max) => Array.isArray(value)
  ? value.map((item) => text(item)).filter(Boolean).slice(0, max)
  : [];

function step(value) {
  if (!value || typeof value !== "object") return null;
  const action = text(value.action, 240);
  if (!action) return null;
  return {
    action,
    basis: text(value.basis, 240),
    kind: value.kind === "inference" ? "inference" : value.kind === "observation" ? "observation" : null,
  };
}

export function presentCoachInterpretation(feedback) {
  if (!feedback || typeof feedback !== "object") return { state: "empty" };
  if (feedback.status === "failed") {
    return { state: "failed", message: text(feedback.feedback, 600) || "The coach insight could not be generated." };
  }

  const verdict = text(feedback.verdict, 600);
  const wentWell = list(feedback.went_well, 4);
  const attention = list(feedback.attention, 4);
  const nextSteps = Array.isArray(feedback.next_steps)
    ? feedback.next_steps.map(step).filter(Boolean).slice(0, 2)
    : [];

  if (!verdict && !wentWell.length && !attention.length && !nextSteps.length) {
    const prose = text(feedback.feedback, 2000);
    if (!prose) return { state: "empty" };
    return {
      state: "legacy",
      text: prose,
      highlights: list(feedback.highlights, 4),
      intensity: feedback.intensity ?? null,
    };
  }

  return {
    state: "structured",
    verdict,
    wentWell,
    attention,
    nextSteps,
    intensity: feedback.intensity ?? null,
  };
}