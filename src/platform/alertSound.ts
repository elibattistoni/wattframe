import { registerPlugin } from "@capacitor/core";

/**
 * The alert sound of a block change, played by the app's own native plugin
 * (`engine/android`, `WattFrameAlertsPlugin.kt`): a short two-note chime at the media volume,
 * so it is heard on a silent phone and through headphones, and other apps' music is lowered
 * for it rather than stopped. In a browser a stand-in (`alertSoundStandIn.ts`) plays the same
 * chime with the Web Audio API and counts what was played, for the browser tests.
 *
 * See docs/architecture.md, "Block change alerts".
 */
export interface WattFrameAlertsPlugin {
  /** Plays the chime once. Answers at once; a sound that cannot play is skipped. */
  playBlockChange(): Promise<void>;
}

export const alerts = registerPlugin<WattFrameAlertsPlugin>("WattFrameAlerts", {
  web: () => import("./alertSoundStandIn").then((module) => new module.AlertSoundStandIn()),
});

/**
 * Plays the block change sound. A sound that could not play is not reported: the edge of
 * the screen still pulses, and nothing the rider could do would bring it back.
 *
 * Only while the app is in sight. A ride on a real trainer goes on in the background (R0.3
 * slice 11), and the page may keep counting down there; a sound out of sight is a background
 * alert, which must follow the rider's notification choices (R0.3 slice 13), so the page
 * plays none.
 */
export function playBlockChangeSound(): void {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  alerts.playBlockChange().catch(() => undefined);
}
