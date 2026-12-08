import styles from "./Button.module.css";

interface ButtonProps {
  children: React.ReactNode;
  onClick: () => void;
}

/** The primary action: one per view or sheet. */
export function PrimaryButton({ children, onClick }: ButtonProps) {
  return (
    <button type="button" className={styles.primary} onClick={onClick}>
      {children}
    </button>
  );
}
