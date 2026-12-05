// Strict byte budget for original provider FIT downloads. A signed and
// allowlisted URL does not establish a trustworthy response size. Never read
// unbounded provider responses into the server worker's memory.
import { MAX_PRIVATE_RECORDING_BYTES } from './privateRecordingArchive.ts';

export async function readBoundedProviderFit(
  response: Response,
  maximumBytes = MAX_PRIVATE_RECORDING_BYTES,
): Promise<Uint8Array | null> {
  if (!response?.ok || !Number.isInteger(maximumBytes) || maximumBytes < 14 ||
      maximumBytes > MAX_PRIVATE_RECORDING_BYTES) return null;
  const advertised = response.headers.get('Content-Length');
  if (advertised !== null) {
    const length = Number(advertised);
    if (!Number.isSafeInteger(length) || length < 14 || length > maximumBytes) return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(maximumBytes);
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return size >= 14 ? buffer.slice(0, size) : null;
      if (!(chunk.value instanceof Uint8Array) || chunk.value.length > maximumBytes - size) {
        await reader.cancel().catch(() => {});
        return null;
      }
      buffer.set(chunk.value, size);
      size += chunk.value.length;
    }
  } finally {
    reader.releaseLock();
  }
}
