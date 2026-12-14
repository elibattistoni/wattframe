import type { Ref } from "react";
import styles from "./Button.module.css";

interface ButtonProps {
  children: React.ReactNode;
  onClick?: () => void;
  /** "submit" sends the form the button is in. */
  type?: "button" | "submit";
  disabled?: boolean;
  /**
   * True while the button cannot be used for a moment. It keeps its look and the focus,
   * and says "unavailable" to a screen reader; the code behind it ignores the press.
   */
  held?: boolean;
  /** The name a screen reader hears, when the text shown is shorter (SmallButton). */
  label?: string;
  /** The button itself, to move the focus to it (SmallButton). */
  ref?: Ref<HTMLButtonElement>;
}

/** The primary action: one per view or sheet. */
export function PrimaryButton({ children, onClick, type = "button", disabled, held }: ButtonProps) {
  return (
    <button
      type={type}
      className={`${styles.button} ${styles.primary}`}
      onClick={onClick}
      disabled={disabled}
      aria-disabled={held || undefined}
    >
      {children}
    </button>
  );
}

/**
 * Any other full-size action, such as Cancel. `dangerText` colours its text for an action that
 * removes something without asking first, such as Device details' "Forget device".
 */
export function SecondaryButton({
  children,
  onClick,
  type = "button",
  disabled,
  held,
  dangerText,
}: ButtonProps & { dangerText?: boolean }) {
  return (
    <button
      type={type}
      className={dangerText ? `${styles.button} ${styles.dangerText}` : styles.button}
      onClick={onClick}
      disabled={disabled}
      aria-disabled={held || undefined}
    >
      {children}
    </button>
  );
}

/** The action that removes something, in a sheet that asks first. */
export function DangerButton({ children, onClick, type = "button", disabled }: ButtonProps) {
  return (
    <button
      type={type}
      className={`${styles.button} ${styles.danger}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

/** A small action next to a value, such as "Edit FTP". It looks 32 px tall and is 44 px to tap. */
export function SmallButton({ children, onClick, held, label, ref }: ButtonProps) {
  return (
    <button
      ref={ref}
      type="button"
      className={styles.small}
      onClick={onClick}
      aria-label={label}
      aria-disabled={held || undefined}
    >
      <span>{children}</span>
    </button>
  );
}

interface StepButtonProps {
  /** What the step does, for screen readers: the button shows only − or +. */
  label: string;
  symbol: "−" | "+";
  onClick: () => void;
  disabled?: boolean;
}

/** The − and + beside a number field. */
export function StepButton({ label, symbol, onClick, disabled }: StepButtonProps) {
  return (
    <button
      type="button"
      className={styles.step}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      {symbol}
    </button>
  );
}
