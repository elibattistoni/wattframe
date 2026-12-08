/** The four destinations of the bottom bar. */
export type Destination = "workouts" | "builder" | "ride" | "profile";

/** The two lists of the Workouts view. */
export type WorkoutsTab = "planned" | "completed";

export interface NavState {
  destination: Destination;
  workoutsTab: WorkoutsTab;
}

export type NavAction =
  { type: "go"; destination: Destination } | { type: "showWorkoutsTab"; tab: WorkoutsTab };

export const initialNavState: NavState = { destination: "workouts", workoutsTab: "planned" };

export function navReducer(state: NavState, action: NavAction): NavState {
  switch (action.type) {
    case "go":
      return state.destination === action.destination
        ? state
        : { ...state, destination: action.destination };
    case "showWorkoutsTab":
      return state.workoutsTab === action.tab ? state : { ...state, workoutsTab: action.tab };
  }
}

/**
 * Android's system back, when no sheet is open (Android v1 rules of the design):
 * Builder, Ride and Profile go to the Workouts list; the Workouts list leaves the app.
 * Back follows these fixed rules, not a history of visited views.
 */
export function systemBack(state: NavState): NavState | "leave" {
  if (state.destination === "workouts") return "leave";
  return { ...state, destination: "workouts" };
}
