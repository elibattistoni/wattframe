import type { Category } from "../../domain/category";
import { SORT_NAMES, type ListView } from "../../domain/listOrder";
import { ZONES } from "../../domain/zones";
import { SortIcon } from "../../ui/icons";
import styles from "./ListControls.module.css";

interface ListControlsProps {
  view: ListView;
  onCategory: (category: Category | null) => void;
  /** Opens the Sort sheet. */
  onSort: () => void;
}

const CHIPS: { category: Category | null; label: string }[] = [
  { category: null, label: "All" },
  ...ZONES.map((zone) => ({ category: zone.id, label: zone.name })),
];

/**
 * Above a list of the Workouts view: a chip for each category, which shows only its
 * items, and the Sort button, which names the order and opens the Sort sheet.
 */
export function ListControls({ view, onCategory, onSort }: ListControlsProps) {
  const order = SORT_NAMES[view.sort];
  return (
    <div className={styles.controls}>
      <div role="group" aria-label="Filter by category" className={styles.chips}>
        {CHIPS.map(({ category, label }) => (
          <button
            key={label}
            type="button"
            className={styles.chip}
            aria-pressed={view.category === category}
            onClick={() => onCategory(category)}
          >
            {label}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={styles.sort}
        // "Sort: newest first. Change sort", "Sort: name A–Z. Change sort".
        aria-label={`Sort: ${order.label.charAt(0).toLowerCase()}${order.label.slice(1)}. Change sort`}
        aria-haspopup="dialog"
        onClick={onSort}
      >
        <SortIcon size={16} />
        {order.short}
      </button>
    </div>
  );
}
