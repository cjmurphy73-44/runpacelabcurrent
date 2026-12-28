import path from "node:path";
import { fileURLToPath } from "node:url";
import { mergeConfig } from "vite";
import appConfig from "../vite.config.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const fixture = (name) => path.resolve(root, "acceptance/fixtures", name);
const replacements = new Map([
  ["@/components/dashboard/TodaySessionCard", fixture("TodaySessionCard.jsx")],
  ["@/components/dashboard/ReadinessScoreCard", fixture("ReadinessScoreCard.jsx")],
  ["@/components/dashboard/CoachHoldCard", fixture("CoachHoldCard.jsx")],
  ["@/components/workout/WorkoutDetailModal", fixture("WorkoutDetailModal.jsx")],
  ["@/hooks/useCoachInjurySignal", fixture("useCoachInjurySignal.js")],
  ["@/context/FitnessContext", fixture("FitnessContext.js")],
]);

export default mergeConfig(appConfig, {
  root,
  plugins: [{
    name: "tpl-fixture-only-module-replacements",
    enforce: "pre",
    resolveId(source) { return replacements.get(source) || null; },
  }],
  server: { host: "127.0.0.1", port: 4178, strictPort: true },
});
