/**
 * A run stuck in "processing" longer than this (e.g. the serverless function
 * was killed mid-run) may be re-claimed. Must exceed the extract route's
 * maxDuration (120s).
 */
export const STALE_PROCESSING_MS = 5 * 60 * 1000;

export function staleProcessingCutoff(now: number = Date.now()): Date {
  return new Date(now - STALE_PROCESSING_MS);
}

export function isProcessingStale(updatedAt: string, now: number = Date.now()): boolean {
  return new Date(updatedAt).getTime() < now - STALE_PROCESSING_MS;
}
