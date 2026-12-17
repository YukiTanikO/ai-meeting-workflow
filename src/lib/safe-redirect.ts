/**
 * Only allow same-origin relative paths as post-login destinations
 * (prevents open redirects via ?next=https://evil.example or //evil.example).
 */
export function safeNextPath(next: unknown, fallback = "/documents"): string {
  if (typeof next !== "string") return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return fallback;
  }
  return next;
}
