import { useQuery } from "@tanstack/react-query";
import { useServices } from "@/services/providers/ServiceContext";
import { useAuth } from "@/lib/AuthContext";
import { interpretAthleteEvidence, interpretRecoveryEvidence } from "@/lib/athleteEvidenceDisplay";

function selectTrainingEvidence(report) {
  if (report.training.state !== "available") {
    throw new Error("Saved training data could not pass the scientific evidence contract. Reference: CONTRACT.");
  }
  return report.training;
}

export const selectRecoveryEvidence = report => report.recovery;

export function useAthleteEvidence(athleteId, select = selectTrainingEvidence) {
  const { functionGateway } = useServices();
  const { user } = useAuth();
  return useQuery({
    queryKey: ["athlete-understanding-readonly-v5", user?.id, athleteId],
    enabled: Boolean(user?.id && athleteId),
    retry: false,
    staleTime: 5 * 60 * 1000,
    placeholderData: undefined,
    select,
    queryFn: async () => {
      if (!user?.id || !athleteId) throw new Error("Sign in to view athlete evidence.");
      // Only the displayed athlete profile reference leaves the browser.
      // The server must independently verify owner access before reading history.
      let response;
      try {
        response=await functionGateway.invoke("athleteUnderstanding",{athlete_id:athleteId});
      } catch (failure) {
        // Only known status codes are shown. Never surface backend exceptions,
        // account identifiers or private health text from a raw error body.
        const status=failure?.response?.status ?? failure?.status;
        const reason=failure?.response?.data?.reason;
        if(status===401) throw new Error("Your session needs to be refreshed. Sign in again.");
        if(status===404) throw new Error("Profile verification failed. Your saved workouts remain available. Reference: PROFILE.");
        if(reason==="workout_history_limit")
          throw new Error("The verified workout history exceeds the supported read limit. Reference: HISTORY_LIMIT.");
        if(reason==="workout_history_identity")
          throw new Error("The workout history did not pass ownership and identity checks. Reference: HISTORY_IDENTITY.");
        if(reason==="workout_history_unavailable" || reason==="workout_source_unavailable")
          throw new Error("Saved workout history could not be read. Reference: HISTORY_READ.");
        if(reason==="analysis_unavailable")
          throw new Error("The science calculation was unavailable. Reference: SCIENCE.");
        throw new Error("The athlete evidence service is unavailable. Reference: SERVICE.");
      }
      const payload = response?.data ?? response;
      return {
        training: interpretAthleteEvidence(payload),
        recovery: interpretRecoveryEvidence(payload),
      };
    },
  });
}
