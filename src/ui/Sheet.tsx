import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { addBackHandler } from "../platform/systemBack";
import { CloseIcon } from "./icons";
import styles from "./Sheet.module.css";

/** How far down the sheet must be dragged to close it. */
const CLOSE_AFTER_PX = 80;

interface SheetBaseProps {
  title: string;
  /** A line under the title. */
  subtitle?: string;
  /** A short value at the right of the title, such as a block's total time. */
  aside?: string;
  /** While true (a save is running) the sheet cannot be dismissed. */
  busy?: boolean;
  /** Shows a Close button beside the title, for a sheet that has no Cancel of its own. */
  closeButton?: boolean;
  /**
   * What gets the focus when the sheet opens. Without it the sheet itself does, so the
   * keyboard stays closed. A sheet with one text field passes the field: the rider
   * came to type.
   */
  initialFocus?: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
}

type SheetProps = SheetBaseProps &
  (
    | {
        /**
         * The safe way out: Cancel or Close. System back, a tap outside the sheet and
         * swiping the sheet down all call it; none of them saves or confirms anything.
         */
        onClose: () => void;
        locked?: false;
      }
    | {
        /**
         * A sheet with no safe way out, such as the Paused sheet: only its own buttons
         * leave it. It has no handle; system back, a tap outside, a swipe and Escape do
         * nothing. Back is still taken, so it never reaches the view behind.
         */
        locked: true;
        onClose?: never;
      }
  );

/**
 * A sheet that slides up from the bottom, over the view. It is the browser's own modal
 * dialog: while it is open the page behind cannot be used or focused, in every web view,
 * and on closing the focus returns to where it was. Sheets can open over one another.
 */
export function Sheet({
  title,
  subtitle,
  aside,
  onClose,
  locked = false,
  busy = false,
  closeButton = false,
  initialFocus,
  children,
}: SheetProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  /** The finger that drags the sheet, and where it started. Other fingers are ignored. */
  const drag = useRef<{ pointer: number; startY: number } | null>(null);
  const [dragged, setDragged] = useState(0);

  /** Nothing dismisses the sheet while it saves, nor ever when it is locked. */
  const fixed = busy || locked;
  const dismiss = () => {
    if (!fixed) onClose?.();
  };

  // System back closes the sheet before it reaches the navigation. While busy, or on a
  // locked sheet, it is still taken, so it does not leave the view behind the sheet.
  const onBack = useEffectEvent(dismiss);
  useEffect(
    () =>
      addBackHandler(() => {
        onBack();
        return true;
      }),
    [],
  );

  // Before the first paint, so the sheet is never shown as a part of the page.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    // The sheet itself takes the focus, not its first field: that would open the keyboard.
    (initialFocus?.current ?? sheetRef.current)?.focus({ preventScroll: true });
    return () => dialog.close();
    // Only when the sheet opens: a later change of the prop must not move the focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * The browser closed the dialog by itself: it does so when asked twice in a row. The
   * app follows, so a sheet is never open for the app and closed on the screen. A sheet
   * that is saving, or locked, opens again. A close that belongs to an earlier opening is
   * ignored.
   */
  function onNativeClose() {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    if (fixed) {
      dialog.showModal();
      sheetRef.current?.focus({ preventScroll: true });
    } else {
      onClose?.();
    }
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    // A locked sheet does not move: a drag would promise a way out it does not have.
    if (drag.current || locked) return;
    // The Close button sits in the part that can be dragged; a press on it is not a drag.
    if (event.target instanceof Element && event.target.closest("button")) return;
    drag.current = { pointer: event.pointerId, startY: event.clientY };
    // Keeps the drag when the finger leaves the handle. jsdom, used in tests, has no capture.
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent) {
    if (drag.current?.pointer !== event.pointerId) return;
    setDragged(Math.max(0, event.clientY - drag.current.startY));
  }

  function onPointerUp(event: React.PointerEvent) {
    if (drag.current?.pointer !== event.pointerId) return;
    const distance = event.clientY - drag.current.startY;
    drag.current = null;
    setDragged(0);
    if (distance >= CLOSE_AFTER_PX) dismiss();
  }

  function onPointerCancel(event: React.PointerEvent) {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setDragged(0);
  }

  return (
    // A tap on the dialog itself is a tap outside the sheet, which fills only its lower part.
    // Keyboards have Escape and the sheet's own Cancel or Close.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={dialogRef}
      className={styles.host}
      aria-labelledby={titleId}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
      // The browser asks to close the dialog (Escape on a keyboard that did not arrive as
      // system back): it does not close by itself, it takes the same way out as the rest.
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onClose={onNativeClose}
    >
      <section
        ref={sheetRef}
        tabIndex={-1}
        className={styles.sheet}
        data-locked={locked || undefined}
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
          {/* The handle is shown only where a swipe down is allowed. */}
          {locked ? null : <div className={styles.handle} aria-hidden="true" />}
          <div className={styles.head}>
            <div className={styles.titles}>
              <h2 id={titleId} className={styles.title}>
                {title}
              </h2>
              {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
            </div>
            {aside ? <p className={styles.aside}>{aside}</p> : null}
            {closeButton ? (
              <button
                type="button"
                className={styles.close}
                aria-label="Close"
                onClick={dismiss}
                disabled={busy}
              >
                <CloseIcon size={20} />
              </button>
            ) : null}
          </div>
        </div>
        {children}
      </section>
    </dialog>
  );
}
