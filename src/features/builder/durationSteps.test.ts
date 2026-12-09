import { expect, test } from "vitest";
import { durationSteps } from "./durationSteps";

const zone = { step: 30, min: 30, max: 10800 };

test("on a step the buttons say the step; off a step, where the duration goes", () => {
  expect(durationSteps(420, "duration", zone)).toEqual({
    down: { label: "Decrease duration by 30 seconds", value: 390 },
    up: { label: "Increase duration by 30 seconds", value: 450 },
  });
  expect(durationSteps(433, "duration", zone)).toEqual({
    down: { label: "Decrease duration to 7:00", value: 420 },
    up: { label: "Increase duration to 7:30", value: 450 },
  });
  expect(durationSteps(17, "work duration", { step: 15, min: 15, max: 3600 })).toEqual({
    down: { label: "Decrease work duration to 0:15", value: 15 },
    up: { label: "Increase work duration to 0:30", value: 30 },
  });
});

test("at a limit the button is off", () => {
  expect(durationSteps(30, "duration", zone).down.value).toBeNull();
  expect(durationSteps(10800, "duration", zone).up.value).toBeNull();
});
