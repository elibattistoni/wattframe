import { useRef, useState } from "react";
import styles from "./StepperField.module.css";

interface StepperFieldProps {
  /** The name of the field for screen readers, such as "Power in watts". */
  label: string;
  /** What the field shows, such as "155 W". */
  shown: string;
  /** What the field holds while the rider types in it, such as "155". */
  typed: string;
  /** The value a typed text means, already inside the limits; null if it means nothing. */
  read: (text: string) => number | null;
  onChange: (value: number) => void;
  /** One step down and one step up; null at a limit. */
  down: { label: string; value: number | null };
  up: { label: string; value: number | null };
  inputMode: "numeric" | "decimal";
  disabled?: boolean;
}

/**
 * A value with − and + beside it. The value can also be typed: it is taken when the
 * rider leaves the field or presses the keyboard's done key, and a text that means
 * nothing puts the old value back.
 */
export function StepperField({
  label,
  shown,
  typed,
  read,
  onChange,
  down,
  up,
  inputMode,
  disabled,
}: StepperFieldProps) {
  /** The text being typed; null while the field only shows the value. */
  const [text, setText] = useState<string | null>(null);
  /** The frame that is about to select the value after a tap; 0 when there is none. */
  const selecting = useRef(0);

  function stopSelecting() {
    cancelAnimationFrame(selecting.current);
    selecting.current = 0;
  }

  function take() {
    if (text === null) return;
    // A field that was only visited keeps its value, also one the limits would move.
    const value = text === typed ? null : read(text);
    if (value !== null) onChange(value);
    setText(null);
  }

  return (
    <div className={styles.stepper}>
      <button
        type="button"
        className={styles.step}
        aria-label={down.label}
        disabled={disabled || down.value === null}
        onClick={() => down.value !== null && onChange(down.value)}
      >
        −
      </button>
      <input
        className={styles.value}
        aria-label={label}
        value={text ?? shown}
        inputMode={inputMode}
        enterKeyHint="done"
        autoComplete="off"
        readOnly={disabled}
        onFocus={(event) => {
          if (disabled) return;
          setText(typed);
          // Typing replaces the value; the rider does not have to delete it first. The
          // browser places its caret after this event, so the selection comes a frame later.
          const field = event.currentTarget;
          stopSelecting();
          selecting.current = requestAnimationFrame(() => {
            selecting.current = 0;
            field.select();
          });
        }}
        // Once anything is typed the selection must not come any more: it would select the
        // first digits, and the next one would replace them. Every keystroke counts, also
        // one that leaves the same text behind, so this is not left to onChange.
        onInput={stopSelecting}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          stopSelecting();
          take();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // The done key takes the value. It does not send the form the field is in.
          event.preventDefault();
          take();
          event.currentTarget.blur();
        }}
      />
      <button
        type="button"
        className={styles.step}
        aria-label={up.label}
        disabled={disabled || up.value === null}
        onClick={() => up.value !== null && onChange(up.value)}
      >
        +
      </button>
    </div>
  );
}
