/**
 * Month names as the lists show them. A fixed list, not the phone's date library: that
 * writes "Sept" on some versions and "Sep" on others.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A day as the lists show it: "5 Dec", or "5 Dec 2025" when it is not in the current year.
 * The day and the year are both taken in the phone's time zone at the moment of the call,
 * so a phone that moved to another zone shows the day of the zone it is in.
 */
export function formatDay(instant: string, now: Date = new Date()): string {
  const date = new Date(instant);
  const day = `${date.getDate()} ${MONTHS[date.getMonth()] ?? ""}`;
  return date.getFullYear() === now.getFullYear() ? day : `${day} ${date.getFullYear()}`;
}

/** "58 min": a duration in a list, in whole minutes and never "0 min". */
export function formatMinutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}
