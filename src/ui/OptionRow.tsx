import { ChevronRightIcon } from "./icons";
import styles from "./OptionRow.module.css";

interface OptionRowProps {
  icon: React.ReactNode;
  title: string;
  /** A line under the title. */
  detail: string;
  onClick: () => void;
  disabled?: boolean;
  /**
   * Cannot be used for a moment (something is being written): it keeps its look and the
   * focus, and a screen reader hears that it cannot be used. The caller ignores the tap.
   */
  held?: boolean;
  /** For an option that removes something. */
  danger?: boolean;
}

/** One choice in a sheet of actions: an icon, what it does, and a line that says more. */
export function OptionRow({
  icon,
  title,
  detail,
  onClick,
  disabled,
  held,
  danger,
}: OptionRowProps) {
  return (
    <button
      type="button"
      className={styles.option}
      data-danger={danger ? "" : undefined}
      onClick={onClick}
      disabled={disabled}
      aria-disabled={held || undefined}
    >
      <span className={styles.icon}>{icon}</span>
      <span>
        <strong className={styles.title}>{title}</strong>{" "}
        <span className={styles.detail}>{detail}</span>
      </span>
      <span className={styles.chevron}>
        <ChevronRightIcon size={18} />
      </span>
    </button>
  );
}
