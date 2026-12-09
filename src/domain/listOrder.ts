import type { Category } from "./category";

/** The four orders of the Sort sheet. */
export type SortOrder = "newest" | "oldest" | "nameAZ" | "nameZA";

/** The Sort sheet's choices, in its order. */
export const SORT_ORDERS: readonly SortOrder[] = ["newest", "oldest", "nameAZ", "nameZA"];

/** Each order as the Sort sheet names it, and as the Sort button does. */
export const SORT_NAMES: Record<SortOrder, { label: string; short: string }> = {
  newest: { label: "Newest first", short: "Newest" },
  oldest: { label: "Oldest first", short: "Oldest" },
  nameAZ: { label: "Name A–Z", short: "A–Z" },
  nameZA: { label: "Name Z–A", short: "Z–A" },
};

/** How a list of the Workouts view is shown: the category chip that is on, and the order. */
export interface ListView {
  /** null is "All". */
  category: Category | null;
  sort: SortOrder;
}

export const DEFAULT_LIST_VIEW: ListView = { category: null, sort: "newest" };

/** What the list needs of an item to filter and sort it. */
export interface Listed {
  name: string;
  category: Category;
}

// Names compare as a reader expects: "a" and "A" together, accents next to their letter,
// "Ride 2" before "Ride 10".
const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * The items of a list as the chips and the Sort sheet ask. `items` comes newest first;
 * the order of two items with the same name (or the same instant) is kept from it, so
 * "Oldest first" turns it round and the names fall back on it.
 */
export function viewOf<T extends Listed>(items: readonly T[], view: ListView): T[] {
  const shown =
    view.category === null ? [...items] : items.filter((item) => item.category === view.category);
  switch (view.sort) {
    case "newest":
      return shown;
    case "oldest":
      return shown.reverse();
    case "nameAZ":
      return shown.sort((a, b) => names.compare(a.name, b.name));
    case "nameZA":
      return shown.sort((a, b) => names.compare(b.name, a.name));
  }
}
