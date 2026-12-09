import { expect, test } from "vitest";
import { DEFAULT_LIST_VIEW, viewOf, type Listed } from "./listOrder";

// Newest first, as the lists hand them over.
const items: Listed[] = [
  { name: "sweet spot", category: 4 },
  { name: "Easy spin", category: 1 },
  { name: "Ride 10", category: 2 },
  { name: "Ride 2", category: 2 },
  { name: "Éclair", category: 3 },
  { name: "Easy spin", category: 2 },
];
const names = (list: Listed[]) => list.map((item) => `${item.name} ${item.category}`);

test("All, newest first, is the list as it came", () => {
  expect(viewOf(items, DEFAULT_LIST_VIEW)).toEqual(items);
  expect(viewOf(items, DEFAULT_LIST_VIEW)).not.toBe(items);
});

test("a category keeps only its items, in the order asked", () => {
  expect(names(viewOf(items, { category: 2, sort: "newest" }))).toEqual([
    "Ride 10 2",
    "Ride 2 2",
    "Easy spin 2",
  ]);
  expect(names(viewOf(items, { category: 2, sort: "oldest" }))).toEqual([
    "Easy spin 2",
    "Ride 2 2",
    "Ride 10 2",
  ]);
  expect(viewOf(items, { category: 6, sort: "newest" })).toEqual([]);
});

test("names sort as a reader expects; the same name keeps the newest first", () => {
  expect(names(viewOf(items, { category: null, sort: "nameAZ" }))).toEqual([
    "Easy spin 1",
    "Easy spin 2",
    "Éclair 3",
    "Ride 2 2",
    "Ride 10 2",
    "sweet spot 4",
  ]);
  expect(names(viewOf(items, { category: null, sort: "nameZA" }))).toEqual([
    "sweet spot 4",
    "Ride 10 2",
    "Ride 2 2",
    "Éclair 3",
    "Easy spin 1",
    "Easy spin 2",
  ]);
});

test("the list handed over is not changed", () => {
  const copy = [...items];
  viewOf(items, { category: null, sort: "oldest" });
  viewOf(items, { category: null, sort: "nameAZ" });
  expect(items).toEqual(copy);
});

test("names equal but for case and accents keep the newest first, in both orders", () => {
  const same: Listed[] = [
    { name: "zone", category: 1 },
    { name: "Zóne", category: 2 },
    { name: "ZONE", category: 3 },
  ];
  expect(names(viewOf(same, { category: null, sort: "nameAZ" }))).toEqual([
    "zone 1",
    "Zóne 2",
    "ZONE 3",
  ]);
  expect(names(viewOf(same, { category: null, sort: "nameZA" }))).toEqual([
    "zone 1",
    "Zóne 2",
    "ZONE 3",
  ]);
});
