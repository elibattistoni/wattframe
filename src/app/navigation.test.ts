import { describe, expect, test } from "vitest";
import { initialNavState, navReducer, systemBack, type Destination } from "./navigation";

describe("navReducer", () => {
  test("starts on the Planned workouts list", () => {
    expect(initialNavState).toEqual({
      destination: "workouts",
      workoutsTab: "planned",
      savedWorkout: null,
    });
  });

  test("goes to a destination and keeps the chosen Workouts tab", () => {
    const completed = navReducer(initialNavState, { type: "showWorkoutsTab", tab: "completed" });
    const profile = navReducer(completed, { type: "go", destination: "profile" });
    expect(profile).toEqual({
      destination: "profile",
      workoutsTab: "completed",
      savedWorkout: null,
    });
  });

  test("returns the same state when nothing changes", () => {
    expect(navReducer(initialNavState, { type: "go", destination: "workouts" })).toBe(
      initialNavState,
    );
    expect(navReducer(initialNavState, { type: "showWorkoutsTab", tab: "planned" })).toBe(
      initialNavState,
    );
  });

  test("a saved workout opens the Planned list and is remembered until the view is left", () => {
    const builder = navReducer(
      { destination: "builder", workoutsTab: "completed", savedWorkout: null },
      { type: "workoutSaved", id: "w1" },
    );
    expect(builder).toEqual({
      destination: "workouts",
      workoutsTab: "planned",
      savedWorkout: "w1",
    });

    // The other tab and a tap on Workouts itself keep it.
    const completed = navReducer(builder, { type: "showWorkoutsTab", tab: "completed" });
    expect(completed.savedWorkout).toBe("w1");
    expect(navReducer(completed, { type: "go", destination: "workouts" })).toBe(completed);

    // Leaving the view forgets it.
    const profile = navReducer(completed, { type: "go", destination: "profile" });
    expect(profile.savedWorkout).toBeNull();
    expect(navReducer(profile, { type: "go", destination: "workouts" }).savedWorkout).toBeNull();
  });
});

describe("systemBack", () => {
  test.each<Destination>(["builder", "ride", "profile"])(
    "from %s it goes to the Workouts list",
    (destination) => {
      expect(systemBack({ destination, workoutsTab: "completed", savedWorkout: null })).toEqual({
        destination: "workouts",
        workoutsTab: "completed",
        savedWorkout: null,
      });
    },
  );

  test("from the Workouts list it leaves the app, on either tab", () => {
    const list = { destination: "workouts", savedWorkout: null } as const;
    expect(systemBack({ ...list, workoutsTab: "planned" })).toBe("leave");
    expect(systemBack({ ...list, workoutsTab: "completed" })).toBe("leave");
    expect(systemBack({ ...list, workoutsTab: "planned", savedWorkout: "w1" })).toBe("leave");
  });
});
