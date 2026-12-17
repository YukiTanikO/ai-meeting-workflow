import "server-only";
import { redactSecrets } from "./config";
import type { ExportErrorKind } from "./types";

/** Adapter failure. `detail` is redacted and meant for server logs / audit only. */
export class ExportError extends Error {
  readonly detail: string;
  constructor(
    readonly kind: ExportErrorKind,
    detail: string,
    readonly httpStatus?: number,
  ) {
    const safe = redactSecrets(detail).slice(0, 500);
    super(`${kind}: ${safe}`);
    this.name = "ExportError";
    this.detail = safe;
  }
}

/** Classifies a thrown fetch error (abort / timeout / network). */
export function fromFetchError(error: unknown): ExportError {
  if (error instanceof ExportError) return error;
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "TimeoutError" || name === "AbortError") return new ExportError("timeout", `${name}: ${message}`);
  if (error instanceof TypeError) return new ExportError("network", `${name}: ${message}`);
  return new ExportError("unknown", `${name}: ${message}`);
}
