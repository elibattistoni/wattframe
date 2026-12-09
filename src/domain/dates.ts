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

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The day a ride was ridden, as the Completed list shows it: "Thu 4 Dec", or "Thu 4 Dec 2025"
 * when it is not in the current year. In the phone's time zone, as `formatDay`.
 */
export function formatRideDay(wallMs: number, now: Date = new Date()): string {
  const date = new Date(wallMs);
  return `${WEEKDAYS[date.getDay()] ?? ""} ${formatDay(date.toISOString(), now)}`;
}

/** "58 min": a duration in a list, in whole minutes and never "0 min". */
export function formatMinutes(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

/** The time of day a ride started, "09:10", on the phone's clock in its time zone. */
export function formatTimeOfDay(wallMs: number): string {
  const date = new Date(wallMs);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}
