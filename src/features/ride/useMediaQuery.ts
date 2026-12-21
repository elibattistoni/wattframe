import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from "react";

/** Whether a media query matches now, followed as it changes. False where it cannot be read. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (typeof window.matchMedia !== "function") return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => typeof window.matchMedia === "function" && window.matchMedia(query).matches,
    () => false,
  );
}

/** The room the app has, as {@link useScreenRoom} measures it. */
export interface ScreenRoom {
  /** The room is the limit or less, the limit grown with a text size above 100 %. */
  low: boolean;
  /**
   * Android's text size as a share of 100 % (1.3 at 130 %). It grows every font in the
   * WebView, but not lengths in px or em, so a size that must follow the text uses it.
   */
  textScale: number;
}

/**
 * Whether the room the app has is [limit] px high or less: the screen less Android's status
 * and navigation bars (`--inset-top`, `--inset-bottom`). The app draws edge to edge, so a
 * `max-height` media query would count the bars as room. Measured on a hidden probe that CSS
 * sizes, so it follows the insets when Capacitor sets them, and the window when it resizes.
 * The limit holds at 100 % text and grows with Android's text size: the probe's 100 px font
 * is computed larger, as every font is. False where nothing is laid out (a probe 0 px high).
 */
export function useScreenRoom(limit: number): ScreenRoom {
  const [room, setRoom] = useState<ScreenRoom>(EVEN);
  useLayoutEffect(() => {
    const probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    Object.assign(probe.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: "0",
      fontSize: `${PROBE_FONT_PX}px`,
      visibility: "hidden",
      pointerEvents: "none",
    });
    // The height of the screen as it is now, where the browser knows it. Chosen here, not with
    // a CSS fallback: with var() in it, an unknown unit would only fail once computed, and
    // the probe would be 0 px high rather than fall back.
    const screen =
      typeof CSS !== "undefined" && CSS.supports?.("height", "100dvh") ? "100dvh" : "100vh";
    probe.style.height = `calc(${screen} - var(--inset-top) - var(--inset-bottom))`;
    document.body.append(probe);
    const measure = () => {
      const height = probe.getBoundingClientRect().height;
      const font = parseFloat(getComputedStyle(probe).fontSize);
      const textScale = font > 0 ? Math.round((font / PROBE_FONT_PX) * 100) / 100 : 1;
      // Smaller text does not lower the limit: the graph and the buttons keep their px sizes.
      const low = height > 0 && height <= limit * Math.max(1, textScale);
      setRoom((was) => (was.low === low && was.textScale === textScale ? was : { low, textScale }));
    };
    measure();
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    resize?.observe(probe);
    window.addEventListener("resize", measure);
    return () => {
      resize?.disconnect();
      window.removeEventListener("resize", measure);
      probe.remove();
    };
  }, [limit]);
  return room;
}

const PROBE_FONT_PX = 100;
const EVEN: ScreenRoom = { low: false, textScale: 1 };
