import { WebPlugin } from "@capacitor/core";
import type { WattFrameAlertsPlugin } from "./alertSound";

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

/** Where the browser tests read what the stand-in played: one entry per chime. */
export const PLAYED_KEY = "wattframeAlertSounds";

declare global {
  interface Window {
    [PLAYED_KEY]?: number[];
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
