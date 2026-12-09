import { DEFAULT_LIST_VIEW, type ListView } from "../domain/listOrder";
import type { RideWorkout } from "../features/ride/planStart";

/** The four destinations of the bottom bar. */
export type Destination = "workouts" | "builder" | "ride" | "profile";

/** The two lists of the Workouts view. */
export type WorkoutsTab = "planned" | "completed";

export interface NavState {
  destination: Destination;
  workoutsTab: WorkoutsTab;
  /**
   * The workout that was just saved in the Builder, by id: the Planned list marks it
   * "New" and says "Saved" until the rider leaves the Workouts view.
   */
  savedWorkout: string | null;
  /**
   * The planned workout whose own view is open over the Workouts list, by id. It fills the
   * screen: the bottom bar is not shown with it.
   */
  openWorkout: string | null;
  /** The row of the Planned list that gets the focus when the list shows again. */
  focusWorkout: string | null;
  /**
   * The completed ride whose own view is open over the Workouts list, by id. Like a planned
   * workout's, it fills the screen.
   */
  openRide: string | null;
  /** The row of the Completed list that gets the focus when the list shows again. */
  focusRide: string | null;
  /**
   * The open ride was just saved, and how: "ended" by End and save, "interrupted" by "Save
   * what was recorded" at launch. Its view says so. Null otherwise.
   */
  rideJustSaved: SavedHow | null;
  /**
   * The planned workout chosen for the Ride ready view's "Planned workout" tab, by id: with
   * "Start workout" on its own view, or picked in Pick mode. One that is no longer there
   * (deleted) counts as none chosen.
   */
  rideWorkout: string | null;
  /**
   * The workout "Ride again" took from a completed ride, for the "Planned workout" tab: the
   * structure kept with the ride, which may no longer be (or never was) a planned workout.
   * It takes the place of `rideWorkout` until another workout is chosen.
   */
  rideAgain: RideWorkout | null;
  /**
   * Pick mode: the Planned list is shown to choose the workout of the Ride ready view. The
   * destination stays Ride, so the Ride tab of the bottom bar stays active.
   */
  picking: boolean;
  /**
   * The category chip and the order of each list. They last while the app is open, also
   * when the rider goes to another view and comes back.
   */
  listViews: Record<WorkoutsTab, ListView>;
  /** The chip and order of the list in Pick mode, apart from the Planned list's own. */
  pickListView: ListView;
}

/** How a ride that was just saved was saved: its Completed view says it differently. */
export type SavedHow = "ended" | "interrupted";

export type NavAction =
  | { type: "go"; destination: Destination }
  | { type: "showWorkoutsTab"; tab: WorkoutsTab }
  | { type: "workoutSaved"; id: string }
  | { type: "openWorkout"; id: string }
  | { type: "closeWorkout" }
  | { type: "workoutDeleted" }
  | { type: "startWorkout"; id: string }
  /** "Ride again" on a completed ride's view: the Ride ready view, with what it rode. */
  | { type: "rideAgain"; workout: RideWorkout }
  | { type: "openRide"; id: string }
  | { type: "closeRide" }
  | { type: "rideDeleted" }
  /**
   * A ride was saved: by "End and save", or by "Save what was recorded" on the Interrupted
   * ride sheet. Its view opens, with the message.
   */
  | { type: "rideSaved"; id: string; how: SavedHow }
  | { type: "setListView"; tab: WorkoutsTab; view: ListView }
  /** "Pick another" or "All planned workouts" on the Ride ready view. */
  | { type: "pickWorkout" }
  /** A tap on a workout of the list in Pick mode. */
  | { type: "workoutPicked"; id: string }
  /** "‹ Ride": back to the Ride ready view with nothing changed. */
  | { type: "cancelPick" }
  | { type: "setPickListView"; view: ListView }
  /** Android's system back, when it does not leave the app (see `systemBack`). */
  | { type: "back" };

export const initialNavState: NavState = {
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
  listViews: { planned: DEFAULT_LIST_VIEW, completed: DEFAULT_LIST_VIEW },
  pickListView: DEFAULT_LIST_VIEW,
};

/** What leaving a view forgets: what was open, where the focus goes back to, the messages. */
const closed = {
  savedWorkout: null,
  openWorkout: null,
  focusWorkout: null,
  openRide: null,
  focusRide: null,
  rideJustSaved: null,
  picking: false,
} as const;

export function navReducer(state: NavState, action: NavAction): NavState {
  switch (action.type) {
    case "go":
      // The Ride tab in Pick mode goes back to the Ride ready view, as "‹ Ride" does.
      return state.destination === action.destination &&
        state.openWorkout === null &&
        state.openRide === null &&
        !state.picking
        ? state
        : { ...state, ...closed, destination: action.destination };
    case "showWorkoutsTab":
      return state.workoutsTab === action.tab ? state : { ...state, workoutsTab: action.tab };
    case "workoutSaved":
      // After saving, the rider is shown where the workout went. A category chip could
      // hide it: the list shows All again, in the order the rider chose.
      return {
        ...state,
        ...closed,
        destination: "workouts",
        workoutsTab: "planned",
        savedWorkout: action.id,
        listViews: {
          ...state.listViews,
          planned: { ...state.listViews.planned, category: null },
        },
      };
    case "openWorkout":
      // From a row of the list, and back from editing it in the Builder.
      return {
        ...state,
        ...closed,
        destination: "workouts",
        workoutsTab: "planned",
        openWorkout: action.id,
      };
    case "closeWorkout":
      // Back to the list, on the row the workout was opened from.
      return state.openWorkout === null
        ? state
        : { ...state, openWorkout: null, focusWorkout: state.openWorkout };
    case "workoutDeleted":
      return { ...state, openWorkout: null, focusWorkout: null };
    case "startWorkout":
      return { ...state, ...closed, destination: "ride", rideWorkout: action.id, rideAgain: null };
    case "rideAgain":
      return {
        ...state,
        ...closed,
        destination: "ride",
        rideWorkout: null,
        rideAgain: action.workout,
      };
    case "openRide":
      return {
        ...state,
        ...closed,
        destination: "workouts",
        workoutsTab: "completed",
        openRide: action.id,
      };
    case "rideSaved":
      // As after saving a workout: a category chip could hide the ride when the rider goes
      // back to the list, so the Completed list shows All again.
      return {
        ...state,
        ...closed,
        destination: "workouts",
        workoutsTab: "completed",
        openRide: action.id,
        rideJustSaved: action.how,
        listViews: {
          ...state.listViews,
          completed: { ...state.listViews.completed, category: null },
        },
      };
    case "closeRide":
      // Back to the Completed list, on the row the ride was opened from.
      return state.openRide === null
        ? state
        : { ...state, ...closed, workoutsTab: "completed", focusRide: state.openRide };
    case "rideDeleted":
      // The Delete ride sheet lands on the Completed list.
      return { ...state, ...closed, workoutsTab: "completed" };
    case "setListView":
      return { ...state, listViews: { ...state.listViews, [action.tab]: action.view } };
    case "pickWorkout":
      return { ...state, ...closed, destination: "ride", picking: true };
    case "workoutPicked":
      return { ...state, picking: false, rideWorkout: action.id, rideAgain: null };
    case "cancelPick":
      return state.picking ? { ...state, picking: false } : state;
    case "setPickListView":
      return { ...state, pickListView: action.view };
    case "back": {
      const next = systemBack(state);
      return next === "leave" ? state : next;
    }
  }
}

/**
 * Android's system back, when no sheet is open (Android v1 rules of the design):
 * a planned workout's or a completed ride's view goes back to the list, as its "Workouts"
 * link does; the list in Pick mode goes back to the Ride ready view, as its "‹ Ride" link
 * does; Builder,
 * Ride and Profile go to the Workouts list; the Workouts list leaves the app.
 * Back follows these fixed rules, not a history of visited views.
 */
export function systemBack(state: NavState): NavState | "leave" {
  if (state.openWorkout !== null) return navReducer(state, { type: "closeWorkout" });
  if (state.openRide !== null) return navReducer(state, { type: "closeRide" });
  if (state.picking) return navReducer(state, { type: "cancelPick" });
  if (state.destination === "workouts") return "leave";
  return navReducer(state, { type: "go", destination: "workouts" });
}
