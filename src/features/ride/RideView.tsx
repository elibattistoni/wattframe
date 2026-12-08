import { EmptyState } from "../../ui/EmptyState";
import { EmptyRideArt } from "../../ui/icons";

/**
 * Placeholder until riding arrives (R0.2). The destination is already in place,
 * so the bottom bar and the paths that lead here are final. The text is not from the design.
 */
export function RideView() {
  return (
    <>
      <h1 className="visually-hidden">Ride</h1>
      <EmptyState
        art={<EmptyRideArt />}
        title="Riding arrives in the next version"
        text="For now you can build workouts and save them."
      />
    </>
  );
}
