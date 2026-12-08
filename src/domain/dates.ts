const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dayAndYear = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/**
 * A day as the lists show it, in the phone's time zone: "5 Dec", or "5 Dec 2025" when it
 * is not in the current year.
 */
export function formatDay(instant: string, now: Date = new Date()): string {
  const date = new Date(instant);
  return (date.getFullYear() === now.getFullYear() ? day : dayAndYear).format(date);
}

/** "58 min": a duration in a list, in whole minutes and never "0 min". */
export function formatMinutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}
