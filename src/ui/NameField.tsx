import { useId } from "react";
import { cutWorkoutName } from "../domain/workoutName";
import styles from "./NameField.module.css";

interface NameFieldProps {
  /** What the field holds, as typed. */
  value: string;
  onChange: (typed: string) => void;
  /** While the name is being saved it cannot change. */
  readOnly?: boolean;
  ref?: React.Ref<HTMLInputElement>;
}

/** The "Name" field of a workout, as the Rename and Save changes sheets show it. */
export function NameField({ value, onChange, readOnly, ref }: NameFieldProps) {
  const id = useId();
  return (
    <div className={styles.group}>
      <label htmlFor={id} className={styles.label}>
        Name
      </label>
      <input
        ref={ref}
        id={id}
        className={styles.field}
        value={value}
        readOnly={readOnly}
        autoComplete="off"
        autoCapitalize="sentences"
        enterKeyHint="done"
        // Not the field's own maxLength: it counts string units and can cut an emoji in half.
        onChange={(event) => onChange(cutWorkoutName(event.target.value))}
      />
    </div>
  );
}
