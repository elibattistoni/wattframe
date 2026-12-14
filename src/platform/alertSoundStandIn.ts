import { WebPlugin } from "@capacitor/core";
import type { NotificationState, WattFrameAlertsPlugin } from "./alertSound";

/**
 * The block change chime: two short notes, the second higher. The native plugin plays the
 * same notes (`BlockChangeChime.kt`): change both together.
 */
export const CHIME_NOTES = [
  { hz: 523.25, startMs: 0, lengthMs: 115 },
  { hz: 659.25, startMs: 135, lengthMs: 210 },
] as const;
/** Each note rises over this long, then fades away to its end. */
export const CHIME_ATTACK_MS = 4;
/** The loudest a note gets, of the full scale. */
export const CHIME_PEAK = 0.59;

/**
 * What the browser's notifications are, scripted in local storage for the browser tests:
 * a `NotificationState` plus `answer`, what the rider answers to Android's dialog. Read at
 * every call. Without a script: Android 12 with notifications on, so no Ride alerts sheet
 * shows (the tests of other screens ride without it).
 */
export const NOTIFICATIONS_KEY = "wattframe.standIn.notifications";

/** Where the browser tests read what the stand-in was asked: "ask" and "settings", in order. */
export const NOTIFICATION_CALLS_KEY = "wattframeNotificationCalls";

interface NotificationScript extends NotificationState {
  answer: "allow" | "refuse";
}

const ANDROID_12: NotificationScript = {
  askable: false,
  permission: "granted",
  enabled: true,
  answer: "allow",
};

function readNotifications(): NotificationScript {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(NOTIFICATIONS_KEY) ?? "null");
    if (typeof raw !== "object" || raw === null) return ANDROID_12;
    return { ...ANDROID_12, ...(raw as Partial<NotificationScript>) };
  } catch {
    return ANDROID_12;
  }
}

function writeNotifications(script: NotificationScript): void {
  globalThis.localStorage?.setItem(NOTIFICATIONS_KEY, JSON.stringify(script));
}

function stateOf({ askable, permission, enabled }: NotificationScript): NotificationState {
  return { askable, permission, enabled };
}

/** Where the browser tests read what the stand-in played: one entry per chime. */
export const PLAYED_KEY = "wattframeAlertSounds";

declare global {
  interface Window {
    [PLAYED_KEY]?: number[];
    [NOTIFICATION_CALLS_KEY]?: string[];
  }
}

/**
 * The alert sound in a browser (`npm run dev` and the browser tests), where there is no
 * native plugin. It plays the chime with the Web Audio API, if the browser lets it, so it can
 * be heard while developing, and keeps the time of each chime in `window[PLAYED_KEY]`.
 */
export class AlertSoundStandIn extends WebPlugin implements WattFrameAlertsPlugin {
  private audio: AudioContext | null = null;

  async playBlockChange(): Promise<void> {
    (window[PLAYED_KEY] ??= []).push(Date.now());
    try {
      this.chime();
    } catch {
      // A browser without sound, or one that refuses it: the count is what the tests need.
    }
  }

  getNotifications(): Promise<NotificationState> {
    return Promise.resolve(stateOf(readNotifications()));
  }

  /**
   * Android's dialog, as the script answers it: it shows only on Android 13+ while the
   * permission may still be asked. A refusal here is final (Android allows one more dialog
   * after a first refusal; the app asks only once anyway).
   */
  askNotifications(): Promise<NotificationState> {
    (window[NOTIFICATION_CALLS_KEY] ??= []).push("ask");
    const script = readNotifications();
    if (!script.askable || script.permission !== "prompt") return Promise.resolve(stateOf(script));
    const next: NotificationScript =
      script.answer === "allow"
        ? { ...script, permission: "granted", enabled: true }
        : { ...script, permission: "denied", enabled: false };
    writeNotifications(next);
    return Promise.resolve(stateOf(next));
  }

  /** Android's settings, where the rider turns notifications on: here they simply are. */
  openNotificationSettings(): Promise<{ done: boolean }> {
    (window[NOTIFICATION_CALLS_KEY] ??= []).push("settings");
    writeNotifications({ ...readNotifications(), permission: "granted", enabled: true });
    return Promise.resolve({ done: true });
  }

  private chime(): void {
    if (typeof AudioContext === "undefined") return;
    const audio = (this.audio ??= new AudioContext());
    void audio.resume();
    const start = audio.currentTime;
    for (const note of CHIME_NOTES) {
      const at = start + note.startMs / 1000;
      const end = at + note.lengthMs / 1000;
      const tone = audio.createOscillator();
      tone.frequency.value = note.hz;
      const level = audio.createGain();
      level.gain.setValueAtTime(0, at);
      level.gain.linearRampToValueAtTime(CHIME_PEAK, at + CHIME_ATTACK_MS / 1000);
      level.gain.exponentialRampToValueAtTime(0.001, end);
      tone.connect(level).connect(audio.destination);
      tone.start(at);
      tone.stop(end);
    }
  }
}
