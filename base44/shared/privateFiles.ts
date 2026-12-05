// base44/shared/privateFiles.ts
// Everything a backend function needs to work with athlete uploads that live in
// PRIVATE storage: resolve a file_uri to a short-lived fetch URL, keep working with
// legacy public URLs already stored on older records, and bind each upload to the
// one athlete allowed to use it.
//
// Athlete recordings and screenshots are personal data. They are uploaded with
// UploadPrivateFile and only ever read through a signed URL created here, never
// through a durable public link.

import { assertSafeFileUrl } from './urlGuard.ts';

/** A private storage reference (anything that is not an http(s) URL). */
export function isPrivateFileUri(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !/^https?:\/\//i.test(value);
}

/** Creates a short-lived signed URL for a private upload and re-checks it is https. */
export async function signedUrlForFile(base44: any, fileUri: string, expiresIn = 300): Promise<string> {
  const res = await base44.asServiceRole.integrations.Core.CreateFileSignedUrl({
    file_uri: fileUri,
    expires_in: expiresIn,
  });
  const signed = res?.signed_url;
  const check = assertSafeFileUrl(signed);
  if (!check.ok) throw new Error('Signed file URL was rejected');
  return signed;
}

/**
 * Resolves a value as stored on a record: a private file_uri (new writes) or a
 * legacy https URL (records created before uploads moved to private storage).
 */
export async function resolveStoredFileUrl(
  base44: any,
  stored: unknown,
  expiresIn = 300,
): Promise<{ ok: boolean; url: string | null }> {
  if (isPrivateFileUri(stored)) {
    try {
      return { ok: true, url: await signedUrlForFile(base44, stored, expiresIn) };
    } catch {
      return { ok: false, url: null };
    }
  }
  if (typeof stored === 'string') {
    const check = assertSafeFileUrl(stored);
    if (check.ok) return { ok: true, url: check.url.toString() };
  }
  return { ok: false, url: null };
}

export type UploadBindingDecision = 'bind' | 'allow' | 'reject';

/**
 * Pure binding rule. An upload reference that is already bound to this athlete is
 * allowed, one bound to a different athlete is rejected, and an unbound reference
 * is bound to the caller on first use.
 */
export function uploadBindingDecision(
  rows: Array<{ athlete_id?: string | null }> | null | undefined,
  athleteId: string,
): UploadBindingDecision {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0) return 'bind';
  return list.some((row) => row?.athlete_id === athleteId) ? 'allow' : 'reject';
}

/**
 * Binds a private upload to an athlete, or rejects it when someone else already
 * owns the reference. Called before the file is read, parsed or sent to a model.
 */
export async function bindAthleteUpload(
  base44: any,
  input: { athleteId: string; fileUri: string; kind: string; userId?: string | null },
): Promise<{ ok: boolean; reason?: string }> {
  const { athleteId, fileUri, kind, userId = null } = input;
  if (!isPrivateFileUri(fileUri)) {
    return { ok: false, reason: 'Uploads must reference private storage' };
  }
  const existing = await base44.asServiceRole.entities.AthleteUpload.filter(
    { file_uri: fileUri },
    '-created_date',
    5,
  );
  const decision = uploadBindingDecision(existing, athleteId);
  if (decision === 'reject') {
    return { ok: false, reason: 'This upload belongs to another athlete' };
  }
  if (decision === 'bind') {
    await base44.asServiceRole.entities.AthleteUpload.create({
      athlete_id: athleteId,
      file_uri: fileUri,
      kind,
      ...(userId ? { uploaded_by_user_id: userId } : {}),
    });
  }
  return { ok: true };
}