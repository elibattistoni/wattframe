import { useEffect, useState } from "react";
import { CheckIcon } from "./icons";
import styles from "./Message.module.css";

interface MessageProps {
  /** What happened, or null when there is nothing to say. */
  text: string | null;
  /** More about it, in a lighter weight: "5×3′ VO2max is in Planned". */
  detail?: string;
  /** The end of the text that only a screen reader needs: "to place 4 of 7". */
  spoken?: string;
  /** "problem" when the text says that something did not work. */
  tone?: "done" | "problem";
  /** A way back, such as "Undo". */
  action?: { label: string; onClick: () => void; disabled?: boolean };
  /**
   * "view" (the default) pins it to the bottom of the view. "bar" when it sits inside a
   * bar that is already pinned there, such as the Ride ready view's Start bar.
   */
  placement?: "view" | "bar";
}

/**
 * A short message at the bottom of a view after something happened.
 * The place it is announced from is always on the page, so a screen reader hears the
 * text when it appears. A screen reader announces a status line that changes, not one
 * that arrives with its text: a message that comes with the view is shown a frame later.
 */
export function Message({
  text,
  detail,
  spoken,
  tone = "done",
  action,
  placement = "view",
}: MessageProps) {
  const [placed, setPlaced] = useState(text === null);
  useEffect(() => {
    if (placed) return;
    const frame = requestAnimationFrame(() => setPlaced(true));
    return () => cancelAnimationFrame(frame);
  }, [placed]);

  return (
    <div role="status" className={placement === "view" ? styles.place : undefined}>
      {text === null || !placed ? null : (
        <div className={styles.message}>
          {tone === "done" ? (
            <span className={styles.mark}>
              <CheckIcon size={14} weight={3} />
            </span>
          ) : null}
          <span className={styles.text}>
            <strong>{text}</strong>
            {spoken ? <span className="visually-hidden"> {spoken}</span> : null}
            {detail ? <span className={styles.detail}> · {detail}</span> : null}
          </span>
          {action ? (
            <button
              type="button"
              className={styles.action}
              data-focus="message-action"
              onClick={action.onClick}
              disabled={action.disabled}
            >
              <span>{action.label}</span>
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
