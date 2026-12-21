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

/**
 * Whether the room the app has is [limit] px high or less: the screen less Android's status
 * and navigation bars (`--inset-top`, `--inset-bottom`). The app draws edge to edge, so a
 * `max-height` media query would count the bars as room. Measured on a hidden probe that CSS
 * sizes, so it follows the insets when Capacitor sets them, and the window when it resizes.
 * False where nothing is laid out (a probe 0 px high).
 */
export function useLowScreen(limit: number): boolean {
  const [low, setLow] = useState(false);
  useLayoutEffect(() => {
    const probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    Object.assign(probe.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: "0",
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
      setLow(height > 0 && height <= limit);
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
  return low;
}
