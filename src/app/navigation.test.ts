import { describe, expect, test } from "vitest";
import { initialNavState, navReducer, systemBack, type Destination } from "./navigation";

describe("navReducer", () => {
  test("starts on the Planned workouts list", () => {
    expect(initialNavState).toEqual({ destination: "workouts", workoutsTab: "planned" });
  });

  test("goes to a destination and keeps the chosen Workouts tab", () => {
    const completed = navReducer(initialNavState, { type: "showWorkoutsTab", tab: "completed" });
    const profile = navReducer(completed, { type: "go", destination: "profile" });
    expect(profile).toEqual({ destination: "profile", workoutsTab: "completed" });
  });

  test("returns the same state when nothing changes", () => {
    expect(navReducer(initialNavState, { type: "go", destination: "workouts" })).toBe(
      initialNavState,
    );
    expect(navReducer(initialNavState, { type: "showWorkoutsTab", tab: "planned" })).toBe(
      initialNavState,
    );
  });
});

describe("systemBack", () => {
  test.each<Destination>(["builder", "ride", "profile"])(
    "from %s it goes to the Workouts list",
    (destination) => {
      expect(systemBack({ destination, workoutsTab: "completed" })).toEqual({
        destination: "workouts",
        workoutsTab: "completed",
      });
    },
  );

  test("from the Workouts list it leaves the app, on either tab", () => {
    expect(systemBack({ destination: "workouts", workoutsTab: "planned" })).toBe("leave");
    expect(systemBack({ destination: "workouts", workoutsTab: "completed" })).toBe("leave");
  });
});
