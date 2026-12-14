import type { NotificationState } from "../../platform/alertSound";

/**
 * Ride alerts (R0.3 slice 11): the notifications of a ride over other apps (the ride
 * notification, block change alerts over other apps, trainer loss). The rules, from the
 * facts Android gives (`NotificationState`):
 *
 * - On Android 13 and later the Ride alerts sheet comes once, before the first ride on a real
 *   trainer, while Android may still show its dialog. Continue opens the dialog, Not now
 *   does not; either way the ride starts and the sheet does not come again. A simulated ride
 *   never runs in the background, so it asks nothing.
 * - Before Android 13 there is no dialog: notifications are on unless the rider turned them
 *   off in Android's settings.
 * - Alerts reach the rider over other apps only with the permission granted and the app's
 *   notifications on. Otherwise every background alert is silent, also trainer loss; the ride
 *   is recorded all the same.
 */

/** Whether alerts over other apps reach the rider. */
export function alertsReachRider(state: NotificationState): boolean {
  return state.permission === "granted" && state.enabled;
}

/** Whether the Ride alerts sheet comes before this start. */
export function asksBeforeStart(
  state: NotificationState,
  asked: boolean,
  simulated: boolean,
): boolean {
  return !simulated && !asked && state.askable && state.permission === "prompt";
}

/**
 * Whether Profile says alerts over other apps are off. Not while the Ride alerts sheet may
 * still come: Android was never asked, and the sheet does the asking.
 */
export function showsAlertsOff(state: NotificationState, asked: boolean): boolean {
  if (alertsReachRider(state)) return false;
  const sheetWillAsk = !asked && state.askable && state.permission === "prompt";
  return !sheetWillAsk;
}
