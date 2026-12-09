import { useEffect, useMemo, useRef, useState } from "react";
import { rideName } from "../../domain/rideSummary";
import { engine, type EngineState, type RecordedRide } from "../../platform/engine";
import { plannedBlocks } from "./planStart";
import { planRows, type PlanRow } from "./planProgress";
import { PowerTrace } from "./powerTrace";

export interface PlannedRide {
  name: string;
  /** The FTP the ride is ridden at: its zones and its graph's scale. */
  ftp: number;
  steps: RecordedRide["steps"];
  rows: PlanRow[];
  /** The power ridden, one value a second of the workout clock. */
  trace: PowerTrace;
  /** Changes whenever the trace does, a value replaced included: a drawing is kept until then. */
  traceRevision: number;
}

/**
 * What the Ride view in plan mode draws besides the engine's state: the workout's name, its
 * steps (the engine wrote them all when the ride started) and the power ridden so far.
 *
 * The recording is read once for the ride, and that read is kept whatever the ride does
 * meanwhile. It is read again only when it is needed: at the next step after a read that
 * failed, and when live states skipped seconds (Android paused the view), to fill them from
 * what was really recorded. Between reads the power of each state is added as it comes, so
 * a long ride is never read again every second. Null until the first read answers.
 */
export function usePlannedRide(state: EngineState, fallbackFtp: number | null): PlannedRide | null {
  const rideId = state.rideId;
  const [ride, setRide] = useState<RecordedRide | null>(null);
  // Made once for the view: the view is made again for another ride (keyed by its id).
  const [trace] = useState(() => new PowerTrace());
  const [traceRevision, setTraceRevision] = useState(0);
  // Each read asked for has a number; one read runs for each. The first is asked for at once.
  const [wanted, setWanted] = useState(1);
  const [pending, setPending] = useState(true);
  // The step a failed read happened in: the next step reads again.
  const [failedAt, setFailedAt] = useState<number | null>(null);
  const latestStep = useRef(state.stepIndex);
  useEffect(() => {
    latestStep.current = state.stepIndex;
  });

  useEffect(() => {
    let present = true;
    // The seconds skipped until now are in this read; one skipped later asks for another.
    trace.reading();
    engine.readRideSoFar().then(
      ({ ride: read }) => {
        if (!present) return;
        setPending(false);
        if (read === null || read.id !== rideId) {
          setFailedAt(latestStep.current);
          return;
        }
        trace.load(read.rows);
        setTraceRevision(trace.revision);
        setRide(read);
        // A read that answered makes any retry planned for a failed one needless.
        setFailedAt(null);
      },
      () => {
        if (!present) return;
        setPending(false);
        setFailedAt(latestStep.current);
      },
    );
    return () => {
      present = false;
    };
  }, [wanted, rideId, trace]);

  function readAgain() {
    setPending(true);
    setWanted(wanted + 1);
  }

  if (!pending && failedAt !== null && state.stepIndex !== failedAt) {
    setFailedAt(null);
    readAgain();
  }

  // The power of this state, kept for the line, as the view renders it. A second already
  // held changes nothing, so rendering one state twice is harmless.
  if (state.state === "running") {
    trace.add(Math.floor(state.workoutMs / 1000), state.powerW);
    if (trace.revision !== traceRevision) setTraceRevision(trace.revision);
  }
  // Seconds skipped, even while a read was on its way (the trace keeps that until the next
  // read is asked for): read once more, after the read that is on its way.
  // Also before a read has answered (a first read that failed): each read asked for clears
  // the flag, so one that keeps failing is asked for again only after a new skip.
  if (trace.wantsRead && !pending) readAgain();

  const current = ride !== null && ride.id === rideId ? ride : null;
  const ftp = current ? (current.ftp ?? fallbackFtp) : null;
  // Made again only for another read or FTP, so the graph keeps its step shapes meanwhile.
  const rows = useMemo(
    () =>
      current && ftp !== null ? planRows(current.steps, plannedBlocks(current.info), ftp) : [],
    [current, ftp],
  );
  if (current === null || ftp === null) return null;
  return {
    name: rideName(current),
    ftp,
    steps: current.steps,
    rows,
    trace,
    traceRevision,
  };
}
