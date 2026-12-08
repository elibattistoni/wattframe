import { expect, test } from "vitest";
import { formatDay, formatMinutes } from "./dates";

const now = new Date("2026-12-08T12:00:00.000Z");

test("a day in the current year is shown without the year", () => {
  expect(formatDay("2026-12-05T12:00:00.000Z", now)).toBe("5 Dec");
  expect(formatDay("2026-01-18T12:00:00.000Z", now)).toBe("18 Jan");
});

test("a day in another year is shown with it", () => {
  expect(formatDay("2025-12-05T12:00:00.000Z", now)).toBe("5 Dec 2025");
});

test("a duration in a list is in whole minutes, and never 0", () => {
  expect(formatMinutes(3480)).toBe("58 min");
  expect(formatMinutes(5490)).toBe("92 min");
  expect(formatMinutes(30)).toBe("1 min");
  expect(formatMinutes(10800)).toBe("180 min");
});
