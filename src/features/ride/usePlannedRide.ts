import { useEffect, useState } from "react";
import { rideName } from "../../domain/rideSummary";
import { engine, type EngineState, type RecordedRide } from "../../platform/engine";
import { plannedBlocks } from "./planStart";
import { planRows, type PlanRow } from "./planProgress";
import type { PowerPoint } from "./RideProgressGraph";

export interface PlannedRide {
  name: string;
  /** The FTP the ride is ridden at: its zones and its graph's scale. */
  ftp: number;
  steps: RecordedRide["steps"];
  rows: PlanRow[];
  /** The power ridden, one point a second of the workout clock, in order. */
  points: PowerPoint[];
}

/** The seconds of the workout clock a row or a state belongs to. */
const secondOf = (workoutMs: number) => Math.floor(workoutMs / 1000);

/**
 * What the Ride view in plan mode draws besides the engine's state: the workout's name, its
 * steps (the engine wrote them all when the ride started) and the power ridden so far. The
 * recording is read once when the view opens, and again at the next step if that read
 * failed; from then on the power of each state is added as it comes, so a long ride is
 * never read again every second. Null until the first read answers.
 */
export function usePlannedRide(state: EngineState, fallbackFtp: number | null): PlannedRide | null {
  const rideId = state.rideId;
  const [ride, setRide] = useState<RecordedRide | null>(null);
  // Second → power; a second is kept once, as the engine writes one row a second.
  const [power, setPower] = useState(() => new Map<number, number>());

  const needed = ride === null || ride.id !== rideId;
  const stepIndex = state.stepIndex;
  useEffect(() => {
    if (!needed) return;
    let present = true;
    engine.readRideSoFar().then(
      ({ ride: read }) => {
        if (!present || read === null || read.id !== rideId) return;
        const seen = new Map<number, number>();
        read.rows.state.forEach((rowState, index) => {
          const watts = read.rows.powerW[index];
          const at = read.rows.workoutMs[index];
          if (rowState !== "running" || watts === null || watts === undefined) return;
          if (at === undefined) return;
          seen.set(secondOf(at), watts);
        });
        // What the states brought while the read was on its way stays.
        setPower((before) => {
          for (const [second, watts] of before) if (!seen.has(second)) seen.set(second, watts);
          return seen;
        });
        setRide(read);
      },
      () => {
        // Read again at the next step.
      },
    );
    return () => {
      present = false;
    };
  }, [needed, rideId, stepIndex]);

  // The power of this state, kept for the line, as the view renders it.
  if (state.state === "running" && state.powerW !== null) {
    const second = secondOf(state.workoutMs);
    if (!power.has(second)) setPower(new Map(power).set(second, state.powerW));
  }

  if (ride === null || ride.id !== rideId) return null;
  const ftp = ride.ftp ?? fallbackFtp;
  if (ftp === null) return null;
  return {
    name: rideName(ride),
    ftp,
    steps: ride.steps,
    rows: planRows(ride.steps, plannedBlocks(ride.info), ftp),
    points: [...power].sort((a, b) => a[0] - b[0]),
  };
}
