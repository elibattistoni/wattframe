import { expect, test } from "vitest";
import type { NotificationState } from "../../platform/alertSound";
import { alertsReachRider, asksBeforeStart, showsAlertsOff } from "./rideAlerts";

const android13 = (
  permission: NotificationState["permission"],
  enabled = permission === "granted",
): NotificationState => ({ askable: true, permission, enabled });
const android12 = (enabled: boolean): NotificationState => ({
  askable: false,
  permission: "granted",
  enabled,
});

test("alerts reach the rider only with the permission granted and notifications on", () => {
  expect(alertsReachRider(android13("granted"))).toBe(true);
  expect(alertsReachRider(android13("granted", false))).toBe(false);
  expect(alertsReachRider(android13("prompt"))).toBe(false);
  expect(alertsReachRider(android13("denied"))).toBe(false);
  expect(alertsReachRider(android12(true))).toBe(true);
  expect(alertsReachRider(android12(false))).toBe(false);
});

test("the Ride alerts sheet comes once, before a real ride, while Android may still ask", () => {
  expect(asksBeforeStart(android13("prompt"), false, false)).toBe(true);
  // Once it had its turn, never again.
  expect(asksBeforeStart(android13("prompt"), true, false)).toBe(false);
  // A simulated ride never runs in the background.
  expect(asksBeforeStart(android13("prompt"), false, true)).toBe(false);
  // Nothing to ask: allowed already, refused for good, or Android 12.
  expect(asksBeforeStart(android13("granted"), false, false)).toBe(false);
  expect(asksBeforeStart(android13("denied"), false, false)).toBe(false);
  expect(asksBeforeStart(android12(false), false, false)).toBe(false);
});

test("Profile says alerts are off once the sheet had its turn, or when nothing will ask", () => {
  // Before the first real ride, the sheet does the asking.
  expect(showsAlertsOff(android13("prompt"), false)).toBe(false);
  // After Not now, or a refusal.
  expect(showsAlertsOff(android13("prompt"), true)).toBe(true);
  expect(showsAlertsOff(android13("denied"), false)).toBe(true);
  // Allowed, then turned off in Android's settings.
  expect(showsAlertsOff(android13("granted", false), false)).toBe(true);
  expect(showsAlertsOff(android13("granted"), true)).toBe(false);
  // Android 12: only Android's settings turn them off.
  expect(showsAlertsOff(android12(false), false)).toBe(true);
  expect(showsAlertsOff(android12(true), false)).toBe(false);
});
