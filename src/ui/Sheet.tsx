import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { addBackHandler } from "../platform/systemBack";
import styles from "./Sheet.module.css";

/** How far down the sheet must be dragged to close it. */
const CLOSE_AFTER_PX = 80;

interface SheetProps {
  title: string;
  /** A line under the title. */
  subtitle?: string;
  /**
   * The safe way out: Cancel or Close. System back, a tap outside the sheet and
   * swiping the sheet down all call it; none of them saves or confirms anything.
   */
  onClose: () => void;
  children: React.ReactNode;
}

/**
 * A sheet that slides up from the bottom, over the view. While it is open the view behind
 * cannot be used, and the focus stays inside the sheet.
 */
export function Sheet({ title, subtitle, onClose, children }: SheetProps) {
  const titleId = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const dragStart = useRef<number | null>(null);
  const [dragged, setDragged] = useState(0);
  const close = useEffectEvent(onClose);

  // System back closes the sheet before it reaches the navigation.
  useEffect(
    () =>
      addBackHandler(() => {
        close();
        return true;
      }),
    [],
  );

  // Everything else on the page is switched off, and the focus moves into the sheet.
  // On closing, both are put back.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const others = [...document.body.children].filter(
      (element): element is HTMLElement =>
        element instanceof HTMLElement && element !== hostRef.current && !element.inert,
    );
    for (const element of others) element.inert = true;
    sheetRef.current?.focus({ preventScroll: true });
    return () => {
      for (const element of others) element.inert = false;
      opener?.focus({ preventScroll: true });
    };
  }, []);

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    dragStart.current = event.clientY;
    // Keeps the drag when the finger leaves the handle. jsdom, used in tests, has no capture.
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent) {
    if (dragStart.current === null) return;
    setDragged(Math.max(0, event.clientY - dragStart.current));
  }

  function onPointerUp() {
    if (dragStart.current === null) return;
    dragStart.current = null;
    if (dragged >= CLOSE_AFTER_PX) onClose();
    else setDragged(0);
  }

  function onPointerCancel() {
    dragStart.current = null;
    setDragged(0);
  }

  return createPortal(
    <div ref={hostRef} className={styles.host}>
      {/* A tap outside the sheet. Keyboards have Escape and the sheet's own Cancel or Close. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div className={styles.scrim} onClick={onClose} />
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={styles.sheet}
        style={
          dragged > 0 ? { transform: `translateY(${dragged}px)`, transition: "none" } : undefined
        }
      >
        <div
          className={styles.grip}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        >
          <div className={styles.handle} aria-hidden="true" />
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
        </div>
        {children}
      </section>
    </div>,
    document.body,
  );
}
