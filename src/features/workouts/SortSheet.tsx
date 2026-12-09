import { useId, useRef, useState } from "react";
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

const ARROWS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/**
 * The Sort sheet of a list: four orders, the one in use ticked. Tapping one sorts the list
 * and closes the sheet, the one in use too. On a keyboard the arrow keys only move the
 * tick, so the rider can look through the orders; Enter or Space takes the ticked one.
 */
export function SortSheet({ current, note, onChoose, onClose }: SortSheetProps) {
  const name = useId();
  const [ticked, setTicked] = useState(current);
  /** An arrow key is down: the change it makes moves the tick and takes nothing. */
  const arrowMove = useRef(false);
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
              checked={order === ticked}
              onKeyDown={(event) => {
                if (ARROWS.has(event.key)) {
                  arrowMove.current = true;
                } else if (event.key === "Enter" || event.key === " ") {
                  // A radio does nothing on Enter by itself, and Space on the ticked one
                  // is not a change: both take the ticked order here.
                  event.preventDefault();
                  choose(ticked);
                }
              }}
              onKeyUp={() => {
                arrowMove.current = false;
              }}
              onChange={() => {
                if (arrowMove.current) setTicked(order);
                else choose(order);
              }}
              // The ticked order does not change, so it sends no change: a tap on it
              // still takes it.
              onClick={() => {
                if (!arrowMove.current && order === ticked) choose(order);
              }}
            />
            <span className={styles.label}>{SORT_NAMES[order].label}</span>
            {order === ticked ? <CheckIcon size={20} weight={2.6} /> : null}
          </label>
        ))}
      </fieldset>
      <p className={styles.note}>{note}</p>
    </Sheet>
  );
}
