import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/lib/AuthContext";
import { resolveHomeAthleteProfile } from "@/lib/resolveHomeAthleteProfile";

export function useAthlete() {
  const { user } = useAuth();
  const linkedId = user?.data?.verified_athlete_profile_id ?? user?.verified_athlete_profile_id;
  const { data, isError, isLoading, refetch } = useQuery({
    queryKey: ["athlete-profile", user?.id, linkedId],
    enabled: Boolean(user?.id),
    retry: false,
    queryFn: () => resolveHomeAthleteProfile(base44.entities.AthleteProfile, user),
  });
  return {
    accountId: user?.id,
    athlete: user?.id ? data?.profile ?? null : null,
    loading: isLoading,
    error: isError || Boolean(data && !data.profile && !data.canBeginOnboarding),
    refetch,
  };
}
