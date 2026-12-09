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

test("every month has three letters, also September", () => {
  const months = Array.from({ length: 12 }, (_, month) =>
    formatDay(new Date(2026, month, 15, 12).toISOString(), now),
  );
  expect(months).toEqual([
    "15 Jan",
    "15 Feb",
    "15 Mar",
    "15 Apr",
    "15 May",
    "15 Jun",
    "15 Jul",
    "15 Aug",
    "15 Sep",
    "15 Oct",
    "15 Nov",
    "15 Dec",
  ]);
});

test("the day and the year come from the time zone the phone is in now", () => {
  const zone = process.env.TZ;
  // 01:00 on 1 January 2027 in London is still 31 December 2026 in Los Angeles.
  const instant = "2027-01-01T01:00:00.000Z";
  try {
    process.env.TZ = "Europe/London";
    expect(formatDay(instant, new Date(instant))).toBe("1 Jan");
    expect(formatDay(instant, new Date("2026-12-31T12:00:00.000Z"))).toBe("1 Jan 2027");
    process.env.TZ = "America/Los_Angeles";
    expect(formatDay(instant, new Date(instant))).toBe("31 Dec");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("a duration in a list is in whole minutes, and never 0", () => {
  expect(formatMinutes(3480)).toBe("58 min");
  expect(formatMinutes(5490)).toBe("92 min");
  expect(formatMinutes(30)).toBe("1 min");
  expect(formatMinutes(10800)).toBe("180 min");
});
