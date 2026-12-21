import { useEffect, useEffectEvent, useState, type RefObject } from "react";
import type { Block } from "../../domain/workout";
import { addBackHandler } from "../../platform/systemBack";
import { edgeSpeed } from "./blockDrag";

/** A block is lifted once it is held this long. */
const HOLD_MS = 400;
/** A finger that moves more than this before that scrolls the graph instead. */
const SLOP_PX = 8;
/** `edgeSpeed` is a frame's worth at 60 frames a second: a faster screen gets less a frame. */
const FRAME_MS = 1000 / 60;

/** The block that is lifted. */
export interface Lift {
  /** The workout it was lifted from: when that changes, there is nothing lifted any more. */
  blocks: readonly Block[];
  index: number;
  /** How far it was moved, in px of the workout: the finger's way and the graph's scroll. */
  shift: number;
  /** The finger has left the spot where it lifted the block. */
  moved: boolean;
  /** The edge the graph is scrolling towards: -1 the start, 1 the end, 0 none. */
  edge: -1 | 0 | 1;
  /** Let go: the block stays in its new place while the new order is written. */
  dropped: boolean;
}

interface Press {
  index: number;
  /** Where the finger is now, and where it was when it came down or lifted the block. */
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  /**
   * "holding" until the block is lifted, "scrolling" once the finger moved before that. The
   * finger stays down after the block went back ("back"): it does nothing until it is up.
   */
  state: "holding" | "scrolling" | "lifted" | "back";
  /** The workout the finger came down on. */
  blocks: readonly Block[];
  /** Once lifted: where the graph was scrolled to. */
  fromScroll: number;
  moved: boolean;
  edge: Lift["edge"];
}

interface BlockDragOptions {
  /** The graph's sideways scroller. Its blocks carry their index in `data-block`. */
  scroller: RefObject<HTMLElement | null>;
  blocks: readonly Block[];
  /** True while nothing may change the workout: that also puts a lifted block back. */
  held: boolean;
  /** The block at `index` was let go, moved by `shift` px. Settles once that is written. */
  onDrop: (index: number, shift: number) => Promise<void>;
}

/**
 * Holding a block lifts it, and it then follows the finger. The graph around it is a native
 * sideways scroller, so the finger is only taken once the block is lifted: moving before
 * that scrolls as anywhere else, and a tap is a tap. It listens to touches, not pointers: a
 * browser ends a pointer as soon as it may scroll, while a touch can still be kept from
 * scrolling after the hold. A mouse can drag too.
 */
export function useBlockDrag({ scroller, blocks, held, onDrop }: BlockDragOptions): Lift | null {
  const [lift, setLift] = useState<Lift | null>(null);

  const mayLift = useEffectEvent(() => !held && blocks.length > 1);
  const workout = useEffectEvent(() => blocks);
  const drop = useEffectEvent(async (index: number, shift: number) => {
    try {
      await onDrop(index, shift);
    } finally {
      setLift(null);
    }
  });

  useEffect(() => {
    if (!scroller.current) return;
    const element: HTMLElement = scroller.current;
    let press: Press | null = null;
    let hold: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let removeBack = () => {};
    /** A click that ends a drag with the mouse must not open the block's sheet. */
    let skipClick = false;

    const shiftOf = (now: Press) => now.x - now.fromX + element.scrollLeft - now.fromScroll;

    function show(now: Press, dropped = false) {
      const { blocks, index, moved, edge } = now;
      setLift({ blocks, index, shift: shiftOf(now), moved, edge, dropped });
    }

    function stopFollowing() {
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      removeBack();
      removeBack = () => {};
    }

    /** The block goes back to where it was. The finger may still be down. */
    function putBack() {
      stopFollowing();
      if (press?.state === "lifted") {
        press.state = "back";
        setLift(null);
      } else if (press?.state === "holding") {
        press.state = "scrolling";
      }
    }

    /** Runs while a block is lifted: the graph scrolls on when the finger is at an edge. */
    function follow(now: Press) {
      let last = performance.now();
      // Kept here with its fractions: the browser may round what it is given.
      let scroll = element.scrollLeft;
      let shown = scroll;
      const step = (time: number) => {
        // Under the finger the workout was replaced, is being written, or a sheet opened.
        if (!mayLift() || workout() !== now.blocks) return putBack();
        const elapsed = Math.max(0, Math.min(50, time - last));
        last = time;
        const { left, right } = element.getBoundingClientRect();
        // A block lifted near an edge stays put until the finger moves.
        const speed = now.moved ? edgeSpeed(now.x, left, right) : 0;
        // Further off than rounding: something else scrolled the graph.
        const at = element.scrollLeft;
        const from = Math.abs(at - scroll) > 1 ? at : scroll;
        const end = element.scrollWidth - element.clientWidth;
        scroll = Math.max(0, Math.min(end, from + (speed * elapsed) / FRAME_MS));
        const towards = scroll === from ? 0 : speed > 0 ? 1 : -1;
        if (speed !== 0) element.scrollLeft = scroll;
        // The block stays under the finger, whatever scrolled the graph.
        if (element.scrollLeft !== shown || towards !== now.edge) {
          shown = element.scrollLeft;
          now.edge = towards;
          show(now);
        }
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    }

    function down(target: EventTarget | null, x: number, y: number) {
      // One gesture at a time: a touch may come during a drag with the mouse.
      putBack();
      skipClick = false;
      const within = target instanceof Element && element.contains(target);
      const block = within ? target.closest("[data-block]") : null;
      press = null;
      if (!block) return;
      const now: Press = {
        index: Number(block.getAttribute("data-block")),
        x,
        y,
        fromX: x,
        fromY: y,
        state: "holding",
        blocks: workout(),
        fromScroll: 0,
        moved: false,
        edge: 0,
      };
      press = now;
      hold = setTimeout(() => {
        if (!mayLift() || workout() !== now.blocks) return;
        now.state = "lifted";
        now.fromX = now.x;
        now.fromScroll = element.scrollLeft;
        // System back puts the block back before it reaches the navigation.
        removeBack = addBackHandler(() => {
          putBack();
          return true;
        });
        show(now);
        follow(now);
      }, HOLD_MS);
    }

    function move(x: number, y: number) {
      if (press === null) return;
      press.x = x;
      press.y = y;
      if (press.state === "holding") {
        if (Math.hypot(x - press.fromX, y - press.fromY) > SLOP_PX) putBack();
      } else if (press.state === "lifted") {
        press.moved ||= Math.abs(x - press.fromX) > SLOP_PX;
        show(press);
      }
    }

    function up() {
      const now = press;
      press = null;
      stopFollowing();
      if (now?.state !== "lifted") return;
      // Nothing is written over a workout that changed, or is changing, meanwhile.
      if (!mayLift() || workout() !== now.blocks) {
        setLift(null);
        return;
      }
      show(now, true);
      void drop(now.index, shiftOf(now));
    }

    /** The finger is ours, not the page's: from the lift until it is up. */
    const ours = () => press?.state === "lifted" || press?.state === "back";

    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      // A second finger, anywhere on the screen: this is not a drag.
      if (event.touches.length !== 1 || !touch) putBack();
      else down(event.target, touch.clientX, touch.clientY);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (ours() && event.cancelable) event.preventDefault();
      const touch = event.touches[0];
      // A move that cannot be cancelled belongs to a scroll that has started.
      if (event.touches.length !== 1 || !touch || !event.cancelable) putBack();
      else move(touch.clientX, touch.clientY);
    };
    const onTouchEnd = (event: TouchEvent) => {
      // No click follows, so a drop never opens the sheet.
      if (ours() && event.cancelable) event.preventDefault();
      if (event.touches.length === 0) up();
    };
    const onTouchCancel = () => {
      putBack();
      press = null;
    };

    const onMouseMove = (event: MouseEvent) => move(event.clientX, event.clientY);
    const onMouseUp = () => {
      stopMouse();
      skipClick = ours();
      // The click comes right after this, or, let go outside the graph, not at all.
      setTimeout(() => (skipClick = false));
      up();
    };
    const stopMouse = () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };
    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      stopMouse();
      down(event.target, event.clientX, event.clientY);
      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
    };
    const onClick = (event: MouseEvent) => {
      if (!skipClick) return;
      skipClick = false;
      event.preventDefault();
      event.stopPropagation();
    };
    // Holding a finger on a block would open the browser's menu.
    const onContextMenu = (event: Event) => event.preventDefault();

    document.addEventListener("touchstart", onTouchStart, { passive: true });
    element.addEventListener("touchmove", onTouchMove, { passive: false });
    element.addEventListener("touchend", onTouchEnd);
    element.addEventListener("touchcancel", onTouchCancel);
    element.addEventListener("mousedown", onMouseDown);
    element.addEventListener("click", onClick, { capture: true });
    element.addEventListener("contextmenu", onContextMenu);
    return () => {
      stopFollowing();
      stopMouse();
      document.removeEventListener("touchstart", onTouchStart);
      element.removeEventListener("touchmove", onTouchMove);
      element.removeEventListener("touchend", onTouchEnd);
      element.removeEventListener("touchcancel", onTouchCancel);
      element.removeEventListener("mousedown", onMouseDown);
      element.removeEventListener("click", onClick, { capture: true });
      element.removeEventListener("contextmenu", onContextMenu);
    };
  }, [scroller]);

  // Also in the very render that brings the new order: nothing jumps in between.
  return lift?.blocks === blocks ? lift : null;
}
