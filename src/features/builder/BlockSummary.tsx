import {
  blockKind,
  blockSeconds,
  formatDuration,
  isIntervals,
  isRamp,
  percentOfFtp,
  totalSeconds,
  wattsOf,
  zoneOfWatts,
  type Block,
  type RoundStep,
} from "../../domain/workout";
import { ZoneFill, ZoneTag } from "../../ui/ZoneBadge";
import { BlockPlace } from "./BlockPlace";
import styles from "./BlockSummary.module.css";

/** How many steps of a round have a row: with more, the heading says that some are not shown. */
const STEPS_SHOWN = 3;

/**
 * The line under the sheet's title: "Zone block", "Warm-up", "Intervals · 4 rounds", or
 * "Intervals · 4 rounds · 6 steps, first 3 shown".
 */
export function blockHeading(block: Block): string {
  if (!isIntervals(block)) return blockKind(block);
  const { repeats, steps } = block;
  const rounds = `${blockKind(block)} · ${repeats === 1 ? "1 round" : `${repeats} rounds`}`;
  return steps.length > STEPS_SHOWN
    ? `${rounds} · ${steps.length} steps, first ${STEPS_SHOWN} shown`
    : rounds;
}

/** A stretch at one power: "Z3 Tempo", "170 W", "8:00". */
function StepRow({ power, seconds, ftp }: RoundStep & { ftp: number }) {
  const watts = wattsOf(power, ftp);
  return (
    <p className={styles.row}>
      <ZoneTag zone={zoneOfWatts(watts, ftp)} /> <span className={styles.power}>{watts} W</span>{" "}
      <span>{formatDuration(seconds)}</span>
    </p>
  );
}

interface BlockSummaryProps {
  blocks: readonly Block[];
  /** The block it is about, counted from 0. */
  index: number;
  ftp: number;
}

/**
 * What a block is, in its sheet: its zone, power and time (for a ramp both ends, for
 * intervals a row for each of the first three steps of a round), a line that says when it starts, and where it
 * sits in the workout.
 */
export function BlockSummary({ blocks, index, ftp }: BlockSummaryProps) {
  const block = blocks[index];
  if (block === undefined) return null;
  const percent = (power: number) => percentOfFtp(wattsOf(power, ftp), ftp);
  const starts = `starts at ${formatDuration(totalSeconds(blocks.slice(0, index)))}`;

  let rows: React.ReactNode;
  let line: string;
  if (isIntervals(block)) {
    // The steps of a round have no identity of their own: the place tells them apart.
    rows = block.steps
      .slice(0, STEPS_SHOWN)
      .map((step, at) => <StepRow key={at} {...step} ftp={ftp} />);
    line = `${formatDuration(blockSeconds(block))} in total`;
  } else if (isRamp(block)) {
    const from = wattsOf(block.from, ftp);
    const to = wattsOf(block.to, ftp);
    rows = (
      <p className={styles.row}>
        <ZoneFill zone={zoneOfWatts(from, ftp)} /> <ZoneFill zone={zoneOfWatts(to, ftp)} />{" "}
        <span className={styles.power}>
          {from} → {to} W
        </span>{" "}
        <span>{formatDuration(block.seconds)}</span>
      </p>
    );
    line = `${percent(block.from)} to ${percent(block.to)}% FTP`;
  } else {
    rows = <StepRow power={block.power} seconds={block.seconds} ftp={ftp} />;
    line = `${percent(block.power)}% FTP`;
  }

  return (
    <div className={styles.summary}>
      {rows}
      <p className={styles.line}>
        {line} · {starts}
      </p>
      <BlockPlace blocks={blocks} index={index} ftp={ftp} />
    </div>
  );
}
