import { DEFAULT_LIST_VIEW, type ListView } from "../domain/listOrder";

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
  /** The open ride was just saved by "End and save": its view says so. */
  rideJustSaved: boolean;
  /**
   * The planned workout chosen with "Start workout", by id, for the Ride view. Riding
   * arrives in R0.2; until then the Ride view is a placeholder that does not read it.
   */
  rideWorkout: string | null;
  /**
   * The category chip and the order of each list. They last while the app is open, also
   * when the rider goes to another view and comes back.
   */
  listViews: Record<WorkoutsTab, ListView>;
}

export type NavAction =
  | { type: "go"; destination: Destination }
  | { type: "showWorkoutsTab"; tab: WorkoutsTab }
  | { type: "workoutSaved"; id: string }
  | { type: "openWorkout"; id: string }
  | { type: "closeWorkout" }
  | { type: "workoutDeleted" }
  | { type: "startWorkout"; id: string }
  | { type: "openRide"; id: string }
  | { type: "closeRide" }
  | { type: "rideDeleted" }
  /** A ride ended with "End and save": its view opens, with the message. */
  | { type: "rideSaved"; id: string }
  | { type: "setListView"; tab: WorkoutsTab; view: ListView }
  /** Android's system back, when it does not leave the app (see `systemBack`). */
  | { type: "back" };

export const initialNavState: NavState = {
  destination: "workouts",
  workoutsTab: "planned",
  savedWorkout: null,
  openWorkout: null,
  focusWorkout: null,
  rideWorkout: null,
  openRide: null,
  focusRide: null,
  rideJustSaved: false,
  listViews: { planned: DEFAULT_LIST_VIEW, completed: DEFAULT_LIST_VIEW },
};

/** What leaving a view forgets: what was open, where the focus goes back to, the messages. */
const closed = {
  savedWorkout: null,
  openWorkout: null,
  focusWorkout: null,
  openRide: null,
  focusRide: null,
  rideJustSaved: false,
} as const;

export function navReducer(state: NavState, action: NavAction): NavState {
  switch (action.type) {
    case "go":
      return state.destination === action.destination &&
        state.openWorkout === null &&
        state.openRide === null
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
      return { ...state, ...closed, destination: "ride", rideWorkout: action.id };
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
        rideJustSaved: true,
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
    case "back": {
      const next = systemBack(state);
      return next === "leave" ? state : next;
    }
  }
}

/**
 * Android's system back, when no sheet is open (Android v1 rules of the design):
 * a planned workout's or a completed ride's view goes back to the list, as its "Workouts"
 * link does; Builder,
 * Ride and Profile go to the Workouts list; the Workouts list leaves the app.
 * Back follows these fixed rules, not a history of visited views.
 */
export function systemBack(state: NavState): NavState | "leave" {
  if (state.openWorkout !== null) return navReducer(state, { type: "closeWorkout" });
  if (state.openRide !== null) return navReducer(state, { type: "closeRide" });
  if (state.destination === "workouts") return "leave";
  return navReducer(state, { type: "go", destination: "workouts" });
}
