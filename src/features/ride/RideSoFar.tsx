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

/** One row of a "so far" list: its mark, its name, its length and what was ridden. */
export interface SoFarRow {
  key: string | number;
  mark: React.ReactNode;
  name: string;
  seconds: number;
  power: string;
}

/**
 * A list of what the ride has done, newest first, below the controls (board 2b of "Ride
 * v1"): "This ride so far" in a free ride, "Completed blocks" in a planned one.
 */
export function SoFarList({ title, rows }: { title: string; rows: readonly SoFarRow[] }) {
  const id = useId();
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby={id} className={styles.soFar}>
      <h3 id={id} className={styles.title}>
        {title}
      </h3>
      <ul className={styles.list}>
        {rows.map((row) => (
          <li key={row.key} className={styles.row}>
            {row.mark}
            <span className={styles.name}>{row.name}</span>
            <span className={styles.time}>{formatDuration(row.seconds)}</span>
            <span className={styles.power}>{row.power}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "This ride so far" (board 2b of "Ride v1"), below "Ride in", reached by scrolling. */
export function RideSoFar({ state, ftp }: { state: EngineState; ftp: number }) {
  const segments = useRideSoFar(state, ftp);
  return (
    <SoFarList
      title="This ride so far"
      rows={segments.map((segment, index) => ({
        // Newest first: the list only grows at its top, so the index from the end is stable.
        key: segments.length - index,
        mark:
          segment.kind === "ramp" ? (
            <SoFarRamp rising={segment.rising} />
          ) : (
            <ZoneBadge zone={segment.zone} />
          ),
        name: segment.name,
        seconds: segment.seconds,
        power: powerText(segment),
      }))}
    />
  );
}

/** "avg 141 W"; a ramp: "92→154 W", where it went. */
function powerText(segment: Segment): string {
  if (segment.kind === "ramp") return `${segment.target.from}→${segment.target.to} W`;
  return segment.averagePower === null ? "avg —" : `avg ${segment.averagePower} W`;
}

/** A ramp's mark in a "so far" list: its picture, as wide as a zone badge. */
export function SoFarRamp({ rising }: { rising: boolean }) {
  return (
    <span className={styles.ramp}>
      <RampIcon type={rising ? "warm-up" : "cool-down"} size={28} />
    </span>
  );
}
