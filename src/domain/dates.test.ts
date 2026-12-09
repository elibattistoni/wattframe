import { expect, test } from "vitest";
import { formatDay, formatMinutes, formatRideDay } from "./dates";

/** Noon of a day in the time zone the tests run in, so the day is the same in every zone. */
const noon = (year: number, month: number, day: number) =>
  new Date(year, month - 1, day, 12).toISOString();

const now = new Date(noon(2026, 12, 8));

test("a day in the current year is shown without the year", () => {
  expect(formatDay(noon(2026, 12, 5), now)).toBe("5 Dec");
  expect(formatDay(noon(2026, 1, 18), now)).toBe("18 Jan");
});

test("a day in another year is shown with it", () => {
  expect(formatDay(noon(2025, 12, 5), now)).toBe("5 Dec 2025");
});

test("every month has three letters, also September", () => {
  const months = Array.from({ length: 12 }, (_, month) =>
    formatDay(noon(2026, month + 1, 15), now),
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

test("the day of a ride has its weekday, and its year when it is not this one", () => {
  expect(formatRideDay(Date.parse(noon(2026, 12, 4)), now)).toBe("Fri 4 Dec");
  expect(formatRideDay(Date.parse(noon(2026, 11, 30)), now)).toBe("Mon 30 Nov");
  expect(formatRideDay(Date.parse(noon(2025, 12, 4)), now)).toBe("Thu 4 Dec 2025");
});

test("the day of a ride is the day in the phone's time zone, late in the evening too", () => {
  const late = new Date(2026, 11, 7, 23, 59).getTime();
  expect(formatRideDay(late, now)).toBe("Mon 7 Dec");
});
