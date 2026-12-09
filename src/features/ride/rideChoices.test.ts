import { expect, test } from "vitest";
import {
  choiceDetail,
  choiceTarget,
  choiceTitle,
  coolDownEndWatts,
  currentChoice,
  RIDE_CHOICES,
} from "./rideChoices";

const FTP = 205;

test("the tiles go warm-up, Z1 to Z6, cool-down", () => {
  expect(RIDE_CHOICES).toEqual(["warm-up", 1, 2, 3, 4, 5, 6, "cool-down"]);
  expect(RIDE_CHOICES.map((choice) => choiceTitle(choice))).toEqual([
    "Warm-up",
    "Z1 Recovery",
    "Z2 Endurance",
    "Z3 Tempo",
    "Z4 Threshold",
    "Z5 VO2max",
    "Z6 Anaerobic",
    "Cool-down",
  ]);
  expect(RIDE_CHOICES.map((choice) => choiceDetail(choice, FTP))).toEqual([
    "Power ramps up",
    "0–113 W",
    "114–154 W",
    "155–185 W",
    "186–215 W",
    "216–246 W",
    "247+ W",
    "Power ramps down",
  ]);
});

test("a zone is reached over 3 s from the current target, at the watts of a zone block", () => {
  // The board's example: Z3 170 W → Z4 200 W at an FTP of 205 W.
  expect(choiceTarget(4, 170, FTP)).toEqual({
    target: { watts: 170, toWatts: 200, seconds: 3, label: "Z4" },
    fromW: 170,
    toW: 200,
    settlesAt: 200,
  });
  // Down works the same way.
  expect(choiceTarget(2, 170, FTP).target).toEqual({
    watts: 170,
    toWatts: 135,
    seconds: 3,
    label: "Z2",
  });
});

test("a zone whose watts the target is already at is a steady step", () => {
  expect(choiceTarget(4, 200, FTP)).toEqual({
    target: { watts: 200, label: "Z4" },
    fromW: 200,
    toW: 200,
    settlesAt: null,
  });
});

test("the warm-up is the start's warm-up, wherever the ride is", () => {
  expect(choiceTarget("warm-up", 250, FTP)).toEqual({
    target: { watts: 92, toWatts: 154, seconds: 600, label: "warm-up" },
    fromW: 92,
    toW: 154,
    settlesAt: null,
  });
});

test("the cool-down ramps from the current target down to 40 % of the FTP over 10 minutes", () => {
  expect(coolDownEndWatts(FTP)).toBe(82);
  expect(choiceTarget("cool-down", 170, FTP)).toEqual({
    target: { watts: 170, toWatts: 82, seconds: 600, label: "cool-down" },
    fromW: 170,
    toW: 82,
    settlesAt: null,
  });
  // Already at or under it: it stays where it is, and never steps up.
  expect(choiceTarget("cool-down", 60, FTP).target).toEqual({ watts: 60, label: "cool-down" });
});

test("the current tile: the ramp while it runs, otherwise the zone of the target", () => {
  expect(currentChoice("warm-up", true, 120, FTP)).toBe("warm-up");
  expect(currentChoice("cool-down", true, 120, FTP)).toBe("cool-down");
  // A ramp that ended holds its power: that power's zone.
  expect(currentChoice("warm-up", false, 154, FTP)).toBe(2);
  // A zone change on its way: the zone it goes to (the watts the stepper shows).
  expect(currentChoice("Z4", true, 200, FTP)).toBe(4);
  expect(currentChoice("Z3", false, 170, FTP)).toBe(3);
});
