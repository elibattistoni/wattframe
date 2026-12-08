import styles from "./EmptyState.module.css";

interface EmptyStateProps {
  art?: React.ReactNode;
  title: string;
  text: string;
  action?: React.ReactNode;
}

/** A centred message for a view that has nothing to show yet. */
export function EmptyState({ art, title, text, action }: EmptyStateProps) {
  return (
    <div className={styles.empty}>
      {art ? <span className={styles.art}>{art}</span> : null}
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.text}>{text}</p>
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
