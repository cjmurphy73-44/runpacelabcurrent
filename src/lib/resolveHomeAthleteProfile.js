// The authenticated SDK can omit created_by_id from an RLS-permitted get.
// Server functions independently verify ownership before serving private data.
export async function resolveHomeAthleteProfile(entity, user) {
  if (!entity?.get || !entity?.filter || !user?.id) {
    throw new Error("Profile resolution unavailable");
  }
  const linkedId = user.data?.verified_athlete_profile_id ?? user.verified_athlete_profile_id;
  const hasExistingLink = linkedId != null && linkedId !== "";
  if (typeof linkedId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(linkedId)) {
    try {
      const response = await entity.get(linkedId);
      const linked = response?.id === linkedId ? response : response?.data;
      if (linked?.id === linkedId) {
        return { profile: linked, hasExistingLink: true, canBeginOnboarding: false };
      }
    } catch {
      // A failed direct read can still recover from an exact creator-scoped result.
    }
  }

  const response = await entity.filter({ created_by_id: user.id }, "-updated_date", 50);
  const owned = Array.isArray(response) ? response : response?.data;
  if (!Array.isArray(owned) || owned.length >= 50) {
    throw new Error("Profile resolution incomplete");
  }
  const profile = owned.find(row =>
    row?.created_by_id === user.id && typeof row.id === "string" && row.id.length > 0 &&
    (!hasExistingLink || row.id === linkedId),
  ) ?? null;
  return { profile, hasExistingLink, canBeginOnboarding: !hasExistingLink && owned.length === 0 };
}
