import { useLayoutEffect, useRef } from "react";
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

/** The width of the fade at the end of the chips (`--fade` in the CSS). */
const FADE_PX = 44;

/**
 * Scrolls the chips sideways, and only them, so that a chip is whole and clear of the fade.
 */
function reveal(chip: HTMLElement) {
  const strip = chip.parentElement;
  if (!strip) return;
  const left = chip.getBoundingClientRect().left - strip.getBoundingClientRect().left;
  const start = strip.scrollLeft + left;
  const end = start + chip.offsetWidth;
  if (start < strip.scrollLeft) strip.scrollLeft = start;
  else if (end > strip.scrollLeft + strip.clientWidth - FADE_PX) {
    strip.scrollLeft = end - strip.clientWidth + FADE_PX;
  }
}

/**
 * Above a list of the Workouts view: a chip for each category, which shows only its
 * items, and the Sort button, which names the order and opens the Sort sheet.
 */
export function ListControls({ view, onCategory, onSort }: ListControlsProps) {
  const order = SORT_NAMES[view.sort];
  const chipsRef = useRef<HTMLDivElement>(null);
  // The list shows again (from another view, or a workout's): the strip starts at its
  // left end, which may hide the chip that is on. It is scrolled into sight.
  useLayoutEffect(() => {
    const pressed = chipsRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (pressed) reveal(pressed);
    // Only when the controls appear: a tapped chip is in sight already.
  }, []);
  return (
    <div className={styles.controls}>
      <div ref={chipsRef} role="group" aria-label="Filter by category" className={styles.chips}>
        {CHIPS.map(({ category, label }) => (
          <button
            key={label}
            type="button"
            className={styles.chip}
            aria-pressed={view.category === category}
            onClick={() => onCategory(category)}
            // The Tab key can reach a chip under the fade or past the end. A tap focuses
            // the chip too, but it is in sight, and the strip must not move under the finger.
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible")) reveal(event.currentTarget);
            }}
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
