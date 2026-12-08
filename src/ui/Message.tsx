import { CheckIcon } from "./icons";
import styles from "./Message.module.css";

interface MessageProps {
  /** What happened, or null when there is nothing to say. */
  text: string | null;
  /** "problem" when the text says that something did not work. */
  tone?: "done" | "problem";
  /** A way back, such as "Undo". */
  action?: { label: string; onClick: () => void; disabled?: boolean };
}

/**
 * A short message that floats at the bottom of a view after something happened.
 * The place it is announced from is always on the page, so a screen reader hears the
 * text when it appears.
 */
export function Message({ text, tone = "done", action }: MessageProps) {
  return (
    <div role="status" className={styles.place}>
      {text === null ? null : (
        <div className={styles.message}>
          {tone === "done" ? (
            <span className={styles.mark}>
              <CheckIcon size={14} weight={3} />
            </span>
          ) : null}
          <strong className={styles.text}>{text}</strong>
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
