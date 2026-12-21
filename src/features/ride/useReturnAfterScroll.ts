import { useCallback, useEffect, useRef, type RefObject } from "react";

/** How long a row the rider scrolled stays where it was left (WF-32, WF-66: 5 s). */
export const RETURN_AFTER_MS = 5000;
/** How long the way back takes. */
export const RETURN_MS = 400;

/** Ease-out cubic: fast at first, settling at the end. */
const easeOut = (share: number) => 1 - (1 - share) ** 3;

/** The system's "remove animations" setting. False where it cannot be read. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * A row that scrolls sideways goes back to its start by itself: [RETURN_AFTER_MS] after the
 * last scroll, touch or click on it, and never while a finger (or the mouse button) is still
 * down. The way back takes [RETURN_MS], ease-out cubic; with "remove animations" it jumps.
 * `returnNow` jumps back at once (a block change), without waiting.
 *
 * A touch is followed with touch events, not pointer events: the browser cancels the pointer
 * as soon as it takes over the scroll, while the finger is still on the row. Only the
 * touches that began on the row count, by their identifier: another finger elsewhere on the
 * screen neither holds the row nor lets it go. Their ends are heard on the window, where
 * they arrive even when the finger is lifted away from the row. The row's own children must
 * not be touch targets that can be removed mid-touch (`pointer-events: none` on them), or
 * the end would go to a removed element and never arrive.
 */
export function useReturnAfterScroll(ref: RefObject<HTMLElement | null>): {
  returnNow: () => void;
} {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frame = useRef<number | null>(null);
  /** The touches that began on the row and are still down, by identifier. */
  const touches = useRef(new Set<number>());
  /** The mouse button held on the row. */
  const mouse = useRef(false);
  /** Where the row's own movement last put it: the scroll that follows is not the rider's. */
  const expected = useRef<number | null>(null);

  const stopTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const stopMoving = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);

  const jumpBack = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    element.scrollLeft = 0;
    expected.current = element.scrollLeft;
  }, [ref]);

  const returnNow = useCallback(() => {
    stopTimer();
    stopMoving();
    jumpBack();
  }, [stopTimer, stopMoving, jumpBack]);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    function goBack() {
      timer.current = null;
      if (!element || touches.current.size > 0 || mouse.current) return;
      const from = element.scrollLeft;
      if (from <= 0) return;
      if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
        jumpBack();
        return;
      }
      const start = performance.now();
      const step = (now: number) => {
        const share = Math.min(1, (now - start) / RETURN_MS);
        element.scrollLeft = from * (1 - easeOut(share));
        expected.current = element.scrollLeft;
        frame.current = share < 1 ? requestAnimationFrame(step) : null;
      };
      frame.current = requestAnimationFrame(step);
    }

    function wait() {
      stopTimer();
      timer.current = setTimeout(goBack, RETURN_AFTER_MS);
    }

    function onScroll() {
      const at = element?.scrollLeft ?? 0;
      // The row's own movement, not the rider's.
      if (expected.current !== null && Math.abs(at - expected.current) < 1) return;
      expected.current = null;
      stopMoving();
      wait();
    }

    function onTouchStart(event: TouchEvent) {
      for (const touch of Array.from(event.changedTouches)) touches.current.add(touch.identifier);
      stopMoving();
      stopTimer();
    }

    function onTouchEnd(event: TouchEvent) {
      let ours = false;
      for (const touch of Array.from(event.changedTouches)) {
        ours = touches.current.delete(touch.identifier) || ours;
      }
      if (ours && touches.current.size === 0) wait();
    }

    function onPointerDown(event: PointerEvent) {
      if (event.pointerType !== "mouse") return;
      mouse.current = true;
      stopMoving();
    }

    function onPointerUp(event: PointerEvent) {
      if (event.pointerType !== "mouse" || !mouse.current) return;
      mouse.current = false;
      wait();
    }

    const held = touches.current;
    element.addEventListener("scroll", onScroll, { passive: true });
    element.addEventListener("touchstart", onTouchStart, { passive: true });
    // A finger or the button may be lifted away from the row.
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });
    element.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      element.removeEventListener("scroll", onScroll);
      element.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      element.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      held.clear();
      mouse.current = false;
      stopTimer();
      stopMoving();
    };
  }, [ref, stopTimer, stopMoving, jumpBack]);

  return { returnNow };
}
