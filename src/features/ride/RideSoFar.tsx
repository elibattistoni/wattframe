import { useEffect, useId, useRef, useState } from "react";
import type { Segment } from "../../domain/rideDetail";
import { formatDuration } from "../../domain/workout";
import { engine, type EngineState } from "../../platform/engine";
import { RampIcon } from "../../ui/RampIcon";
import { ZoneBadge } from "../../ui/ZoneBadge";
import { finishedSegments, liveSegment, segmentKey } from "./segmentsSoFar";
import styles from "./RideSoFar.module.css";

/**
 * The segments of the ride that have ended, newest first. The engine's recording is read
 * when the view opens and each time the ride moves to another segment: the one before has
 * then ended. Nothing is kept in the interface, so a view made again mid-ride shows the
 * same. A read that fails leaves the list as it was, until the next segment.
 */
export function useRideSoFar(state: EngineState, ftp: number): Segment[] {
  const rideId = state.rideId;
  const key = segmentKey(liveSegment(state, ftp));
  const [segments, setSegments] = useState<Segment[]>([]);
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });
  /** Each read gets a number: an answer older than the last one shown is dropped. */
  const reads = useRef({ begun: 0, shown: 0 });

  useEffect(() => {
    let present = true;
    const order = ++reads.current.begun;
    engine.readRideSoFar().then(
      ({ ride }) => {
        if (!present || order < reads.current.shown) return;
        if (ride === null || ride.id !== rideId) return;
        reads.current.shown = order;
        setSegments(finishedSegments(ride, ftp, liveSegment(latest.current, ftp)));
      },
      () => {
        // Read again at the next segment.
      },
    );
    return () => {
      present = false;
    };
  }, [key, rideId, ftp]);

  return segments;
}

/** "This ride so far" (board 2b of "Ride v1"), below "Ride in", reached by scrolling. */
export function RideSoFar({ state, ftp }: { state: EngineState; ftp: number }) {
  const title = useId();
  const segments = useRideSoFar(state, ftp);
  if (segments.length === 0) return null;
  return (
    <section aria-labelledby={title} className={styles.soFar}>
      <h3 id={title} className={styles.title}>
        This ride so far
      </h3>
      <ul className={styles.list}>
        {segments.map((segment, index) => (
          // Newest first: the list only grows at its top, so the index from the end is stable.
          <li key={segments.length - index} className={styles.row}>
            <SegmentMark segment={segment} />
            <span className={styles.name}>{segment.name}</span>
            <span className={styles.time}>{formatDuration(segment.seconds)}</span>
            <span className={styles.power}>{powerText(segment)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "avg 141 W"; a ramp: "92→154 W", where it went. */
function powerText(segment: Segment): string {
  if (segment.kind === "ramp") return `${segment.target.from}→${segment.target.to} W`;
  return segment.averagePower === null ? "avg —" : `avg ${segment.averagePower} W`;
}

function SegmentMark({ segment }: { segment: Segment }) {
  if (segment.kind === "ramp") {
    return (
      <span className={styles.ramp}>
        <RampIcon type={segment.rising ? "warm-up" : "cool-down"} size={28} />
      </span>
    );
  }
  return <ZoneBadge zone={segment.zone} />;
}
