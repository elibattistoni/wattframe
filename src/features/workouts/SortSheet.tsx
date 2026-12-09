import { useId } from "react";
import { SORT_NAMES, SORT_ORDERS, type SortOrder } from "../../domain/listOrder";
import { CheckIcon } from "../../ui/icons";
import { Sheet } from "../../ui/Sheet";
import styles from "./SortSheet.module.css";

interface SortSheetProps {
  current: SortOrder;
  /** The line under the choices: what "newest" and "oldest" go by in this list. */
  note: string;
  onChoose: (order: SortOrder) => void;
  onClose: () => void;
}

/**
 * The Sort sheet of a list: four orders, the one in use ticked. Tapping one sorts the list
 * and closes the sheet, the one in use too.
 */
export function SortSheet({ current, note, onChoose, onClose }: SortSheetProps) {
  const name = useId();
  const choose = (order: SortOrder) => {
    onChoose(order);
    onClose();
  };
  return (
    <Sheet title="Sort" onClose={onClose} closeButton>
      <fieldset className={styles.choices}>
        <legend className={styles.legend}>Sort order</legend>
        {SORT_ORDERS.map((order) => (
          <label key={order} className={styles.option}>
            <input
              type="radio"
              name={name}
              className={styles.radio}
              checked={order === current}
              onChange={() => choose(order)}
              // The order in use does not change, so it sends no change: a tap on it
              // still closes the sheet.
              onClick={() => {
                if (order === current) choose(order);
              }}
            />
            <span className={styles.label}>{SORT_NAMES[order].label}</span>
            {order === current ? <CheckIcon size={20} weight={2.6} /> : null}
          </label>
        ))}
      </fieldset>
      <p className={styles.note}>{note}</p>
    </Sheet>
  );
}
