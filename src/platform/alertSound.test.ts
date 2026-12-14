import { afterEach, expect, test, vi } from "vitest";
import { playBlockChangeSound } from "./alertSound";
import { PLAYED_KEY } from "./alertSoundStandIn";

afterEach(() => {
  vi.restoreAllMocks();
  window[PLAYED_KEY] = undefined;
});

test("the chime plays while the app is in sight", async () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  playBlockChangeSound();
  await vi.waitFor(() => expect(window[PLAYED_KEY]).toHaveLength(1));
});

test("out of sight the page plays no chime: background alerts are not the page's", async () => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  playBlockChangeSound();
  // The plugin loads on first use: give it the time it would need to play.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(window[PLAYED_KEY]).toBeUndefined();
});
