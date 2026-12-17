const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** Formats an ISO timestamp in JST (server and client render the same string). */
export function formatDateTime(iso: string): string {
  return dateTimeFormat.format(new Date(iso));
}
