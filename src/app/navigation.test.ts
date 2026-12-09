import { describe, expect, test } from "vitest";
import {
  initialNavState,
  navReducer,
  systemBack,
  type Destination,
  type NavState,
} from "./navigation";

const at = (state: Partial<NavState>): NavState => ({ ...initialNavState, ...state });

describe("navReducer", () => {
  test("starts on the Planned workouts list", () => {
    expect(initialNavState).toEqual({
      destination: "workouts",
      workoutsTab: "planned",
      savedWorkout: null,
      openWorkout: null,
      focusWorkout: null,
      rideWorkout: null,
      rideAgain: null,
      openRide: null,
      focusRide: null,
      rideJustSaved: null,
      picking: false,
      listViews: {
        planned: { category: null, sort: "newest" },
        completed: { category: null, sort: "newest" },
      },
      pickListView: { category: null, sort: "newest" },
    });
  });

  test("each list keeps its chip and order while the app is open", () => {
    const tempo = navReducer(initialNavState, {
      type: "setListView",
      tab: "planned",
      view: { category: 3, sort: "nameAZ" },
    });
    expect(tempo.listViews).toEqual({
      planned: { category: 3, sort: "nameAZ" },
      completed: { category: null, sort: "newest" },
    });
    // Another view, a workout's own view, and back: still there.
    const profile = navReducer(tempo, { type: "go", destination: "profile" });
    const open = navReducer(navReducer(profile, { type: "go", destination: "workouts" }), {
      type: "openWorkout",
      id: "w1",
    });
    expect(navReducer(open, { type: "closeWorkout" }).listViews).toBe(tempo.listViews);
  });

  test("a saved workout shows All on the Planned list, in the order chosen", () => {
    const filtered = at({
      destination: "builder",
      listViews: {
        planned: { category: 6, sort: "oldest" },
        completed: { category: 2, sort: "nameZA" },
      },
    });
    expect(navReducer(filtered, { type: "workoutSaved", id: "w1" }).listViews).toEqual({
      planned: { category: null, sort: "oldest" },
      completed: { category: 2, sort: "nameZA" },
    });
  });

  test("goes to a destination and keeps the chosen Workouts tab", () => {
    const completed = navReducer(initialNavState, { type: "showWorkoutsTab", tab: "completed" });
    const profile = navReducer(completed, { type: "go", destination: "profile" });
    expect(profile).toEqual(at({ destination: "profile", workoutsTab: "completed" }));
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
    const builder = navReducer(at({ destination: "builder", workoutsTab: "completed" }), {
      type: "workoutSaved",
      id: "w1",
    });
    expect(builder).toEqual(at({ savedWorkout: "w1" }));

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

describe("a planned workout's view", () => {
  test("opens over the Planned list and ends the moment after saving", () => {
    const open = navReducer(at({ savedWorkout: "w0", workoutsTab: "completed" }), {
      type: "openWorkout",
      id: "w1",
    });
    expect(open).toEqual(at({ openWorkout: "w1" }));
  });

  test("closes to the list with the focus for its row; a delete closes it without", () => {
    const open = at({ openWorkout: "w1" });
    expect(navReducer(open, { type: "closeWorkout" })).toEqual(at({ focusWorkout: "w1" }));
    expect(navReducer(open, { type: "workoutDeleted" })).toEqual(at({}));
    expect(navReducer(at({}), { type: "closeWorkout" })).toEqual(at({}));
  });

  test("opens again from the Builder after an edit", () => {
    expect(navReducer(at({ destination: "builder" }), { type: "openWorkout", id: "w1" })).toEqual(
      at({ openWorkout: "w1" }),
    );
  });

  test("a destination closes it, the Workouts one too", () => {
    const open = at({ openWorkout: "w1" });
    expect(navReducer(open, { type: "go", destination: "builder" })).toEqual(
      at({ destination: "builder" }),
    );
    expect(navReducer(open, { type: "go", destination: "workouts" })).toEqual(at({}));
  });

  test("Start workout goes to the Ride view with the chosen workout", () => {
    expect(navReducer(at({ openWorkout: "w1" }), { type: "startWorkout", id: "w1" })).toEqual(
      at({ destination: "ride", rideWorkout: "w1" }),
    );
  });
});

describe("Ride again", () => {
  const again = {
    name: "Free ride",
    blocks: [{ type: "steady" as const, power: 0.7, seconds: 600 }],
  };

  test("goes to the Ride view with the ride's workout in place of a chosen one", () => {
    const open = at({ openRide: "20261204-173000", workoutsTab: "completed", rideWorkout: "w1" });
    expect(navReducer(open, { type: "rideAgain", workout: again })).toEqual(
      at({ destination: "ride", workoutsTab: "completed", rideAgain: again }),
    );
  });

  test("another workout chosen takes its place", () => {
    const ride = at({ destination: "ride", rideAgain: again });
    expect(navReducer(ride, { type: "workoutPicked", id: "w2" })).toEqual(
      at({ destination: "ride", rideWorkout: "w2" }),
    );
    expect(navReducer(ride, { type: "startWorkout", id: "w3" })).toEqual(
      at({ destination: "ride", rideWorkout: "w3" }),
    );
  });

  test("stays while the rider looks elsewhere, and after Pick mode left with nothing chosen", () => {
    const ride = at({ destination: "ride", rideAgain: again });
    const away = navReducer(ride, { type: "go", destination: "profile" });
    expect(navReducer(away, { type: "go", destination: "ride" })).toEqual(ride);
    const picking = navReducer(ride, { type: "pickWorkout" });
    expect(navReducer(picking, { type: "cancelPick" })).toEqual(ride);
  });
});

describe("Pick mode", () => {
  const ride = at({ destination: "ride", rideWorkout: "w1" });

  test("Pick another opens the list in Pick mode; the Ride destination stays", () => {
    expect(navReducer(ride, { type: "pickWorkout" })).toEqual({ ...ride, picking: true });
  });

  test("a tap on a workout comes back with it chosen", () => {
    const picking = navReducer(ride, { type: "pickWorkout" });
    expect(navReducer(picking, { type: "workoutPicked", id: "w2" })).toEqual({
      ...ride,
      rideWorkout: "w2",
    });
  });

  test("Ride comes back with nothing changed, so do system back and the Ride tab", () => {
    const picking = navReducer(ride, { type: "pickWorkout" });
    expect(navReducer(picking, { type: "cancelPick" })).toEqual(ride);
    expect(systemBack(picking)).toEqual(ride);
    expect(navReducer(picking, { type: "go", destination: "ride" })).toEqual(ride);
    expect(navReducer(ride, { type: "cancelPick" })).toBe(ride);
  });

  test("another destination ends it", () => {
    const picking = navReducer(ride, { type: "pickWorkout" });
    expect(navReducer(picking, { type: "go", destination: "profile" })).toEqual({
      ...ride,
      destination: "profile",
    });
  });

  test("keeps its own chip and order, apart from the Planned list's", () => {
    const view = { category: 2, sort: "nameAZ" } as const;
    const next = navReducer(ride, { type: "setPickListView", view });
    expect(next.pickListView).toEqual(view);
    expect(next.listViews).toBe(ride.listViews);
  });

  test("Start workout on a planned workout ends a pick that was left open", () => {
    const picking = at({ destination: "ride", picking: true });
    expect(navReducer(picking, { type: "startWorkout", id: "w3" })).toEqual(
      at({ destination: "ride", rideWorkout: "w3" }),
    );
  });
});

describe("systemBack", () => {
  test.each<Destination>(["builder", "ride", "profile"])(
    "from %s it goes to the Workouts list",
    (destination) => {
      expect(systemBack(at({ destination, workoutsTab: "completed" }))).toEqual(
        at({ workoutsTab: "completed" }),
      );
    },
  );

  test("from the Workouts list it leaves the app, on either tab", () => {
    expect(systemBack(at({ workoutsTab: "planned" }))).toBe("leave");
    expect(systemBack(at({ workoutsTab: "completed" }))).toBe("leave");
    expect(systemBack(at({ savedWorkout: "w1" }))).toBe("leave");
  });

  test("from a planned workout's view it goes back to the list, on its row", () => {
    expect(systemBack(at({ openWorkout: "w1" }))).toEqual(at({ focusWorkout: "w1" }));
  });
});

test("the back action does what system back says, and nothing where back leaves the app", () => {
  const open = navReducer(initialNavState, { type: "openWorkout", id: "w1" });
  expect(navReducer(open, { type: "back" })).toEqual(systemBack(open));
  const builder = navReducer(initialNavState, { type: "go", destination: "builder" });
  expect(navReducer(builder, { type: "back" })).toEqual(systemBack(builder));
  expect(navReducer(initialNavState, { type: "back" })).toBe(initialNavState);
});

describe("a completed ride's view", () => {
  test("opens from the Completed list and goes back to its row", () => {
    const open = navReducer(at({ workoutsTab: "completed" }), { type: "openRide", id: "r1" });
    expect(open).toEqual(at({ workoutsTab: "completed", openRide: "r1" }));
    const back = navReducer(open, { type: "closeRide" });
    expect(back).toEqual(at({ workoutsTab: "completed", focusRide: "r1" }));
    expect(navReducer(back, { type: "closeRide" })).toBe(back);
  });

  test("system back closes it, as its Workouts link does", () => {
    const open = at({ workoutsTab: "completed", openRide: "r1" });
    expect(systemBack(open)).toEqual(at({ workoutsTab: "completed", focusRide: "r1" }));
  });

  test("after Delete ride the Completed list shows, with no row to return to", () => {
    const open = at({ workoutsTab: "completed", openRide: "r1" });
    expect(navReducer(open, { type: "rideDeleted" })).toEqual(at({ workoutsTab: "completed" }));
  });

  test("End and save opens the ride with its message, from anywhere; leaving forgets it", () => {
    const saved = navReducer(at({ destination: "ride", openWorkout: "w1" }), {
      type: "rideSaved",
      id: "r1",
      how: "ended",
    });
    expect(saved).toEqual(at({ workoutsTab: "completed", openRide: "r1", rideJustSaved: "ended" }));
    expect(navReducer(saved, { type: "closeRide" }).rideJustSaved).toBeNull();
    expect(navReducer(saved, { type: "go", destination: "workouts" })).toEqual(
      at({ workoutsTab: "completed" }),
    );
  });

  test("Save what was recorded opens the ride with its own message", () => {
    const saved = navReducer(at({}), { type: "rideSaved", id: "r2", how: "interrupted" });
    expect(saved).toEqual(
      at({ workoutsTab: "completed", openRide: "r2", rideJustSaved: "interrupted" }),
    );
  });

  test("a saved ride shows All on the Completed list, in the order chosen", () => {
    const filtered = at({
      destination: "ride",
      listViews: {
        planned: { category: 6, sort: "oldest" },
        completed: { category: 2, sort: "nameZA" },
      },
    });
    expect(navReducer(filtered, { type: "rideSaved", id: "r1", how: "ended" }).listViews).toEqual({
      planned: { category: 6, sort: "oldest" },
      completed: { category: null, sort: "nameZA" },
    });
  });

  test("a bottom-bar tap leaves it, also for the Workouts destination it is in", () => {
    const open = at({ workoutsTab: "completed", openRide: "r1" });
    expect(navReducer(open, { type: "go", destination: "profile" })).toEqual(
      at({ destination: "profile", workoutsTab: "completed" }),
    );
  });

  test("opening a planned workout closes a ride, and the other way round", () => {
    const ride = at({ workoutsTab: "completed", openRide: "r1" });
    expect(navReducer(ride, { type: "openWorkout", id: "w1" })).toEqual(at({ openWorkout: "w1" }));
    const workout = at({ openWorkout: "w1" });
    expect(navReducer(workout, { type: "openRide", id: "r1" })).toEqual(
      at({ workoutsTab: "completed", openRide: "r1" }),
    );
  });
});
