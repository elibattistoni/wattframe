import { expect, test } from "vitest";
import { formatRange, zoneRanges, ZONES } from "./zones";

const ranges = (ftp: number) => zoneRanges(ftp).map(formatRange);

test("the zones of the design at 205 W", () => {
  expect(ranges(205)).toEqual(["0–113", "114–154", "155–185", "186–215", "216–246", "247+"]);
});

test("the zones of the design at 210 W, where four limits fall on half a watt", () => {
  expect(ranges(210)).toEqual(["0–116", "117–158", "159–189", "190–221", "222–252", "253+"]);
});

test("the zones at 220 W", () => {
  expect(ranges(220)).toEqual(["0–121", "122–165", "166–198", "199–231", "232–264", "265+"]);
});

test.each([50, 137, 333, 600])("at %i W the zones leave no gap and do not overlap", (ftp) => {
  const all = zoneRanges(ftp);
  expect(all[0]?.from).toBe(0);
  all.slice(1).forEach((range, index) => {
    expect(range.from).toBe((all[index]?.to ?? NaN) + 1);
  });
  expect(all.at(-1)?.to).toBeNull();
});

test("there are six zones, named as in the design", () => {
  expect(ZONES.map((zone) => `Z${zone.id} ${zone.name}`)).toEqual([
    "Z1 Recovery",
    "Z2 Endurance",
    "Z3 Tempo",
    "Z4 Threshold",
    "Z5 VO2max",
    "Z6 Anaerobic",
  ]);
});
