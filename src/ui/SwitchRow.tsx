import styles from "./SwitchRow.module.css";

interface SwitchRowProps {
  icon: React.ReactNode;
  title: string;
  /** A line under the title. */
  detail: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

/**
 * A setting that is on or off, as a row like `OptionRow`'s: an icon, what it is, a line that
 * says more, and the switch (Profile v1 board 1). The whole row is the switch: one tap turns
 * it over, and a screen reader hears its title and whether it is on.
 */
export function SwitchRow({ icon, title, detail, on, onChange }: SwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={styles.row}
      onClick={() => onChange(!on)}
    >
      <span className={styles.icon}>{icon}</span>
      <span>
        <strong className={styles.title}>{title}</strong>{" "}
        <span className={styles.detail}>{detail}</span>
      </span>
      <span className={styles.track} aria-hidden="true">
        <span className={styles.thumb} />
      </span>
    </button>
  );
}
