/** FTP is a whole number of watts between these limits. */
export const FTP_MIN = 50;
export const FTP_MAX = 600;

export function isValidFtp(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isInteger(value) && value >= FTP_MIN && value <= FTP_MAX
  );
}

/** Keeps the digits of what was typed, at most three. */
export function ftpDigits(text: string): string {
  return text.replace(/\D/g, "").slice(0, 3);
}

/** The number typed, or null when nothing was typed. It may be outside the limits. */
export function parseFtp(digits: string): number | null {
  return digits === "" ? null : Number(digits);
}

export function clampFtp(value: number): number {
  return Math.min(FTP_MAX, Math.max(FTP_MIN, value));
}

/**
 * The FTP a planned workout's watts come from: its own (a custom FTP, saved with it), or
 * the Profile FTP when it has none. Its blocks keep shares of the FTP, so this FTP is all
 * that turns them into watts: in the Builder, the lists, the workout's view and the ride.
 */
export function workoutFtp(own: number | undefined, profile: number): number {
  return own ?? profile;
}
