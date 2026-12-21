import { blockSeconds, totalSeconds, zonesOfEnds, type Block } from "../../domain/workout";
import { BlockShape } from "./BlockShape";
import styles from "./BlockPlace.module.css";
import { boxOfBlock, GRAPH, type BlockBox } from "./graph";

/** The drawing's width in units: about the px it gets on a 360 px phone. */
const WIDTH = 328;
/** The plot, 168 units tall, is squeezed into this many px, and a block is at least 2 px tall. */
const PLOT_PX = 20;
const PLOT = GRAPH.base - GRAPH.top;
const MIN_HEIGHT = (2 * PLOT) / PLOT_PX;

/** The box with its low parts raised, so they can still be seen when it is squeezed. */
function raised(box: BlockBox): BlockBox {
  const highest = GRAPH.base - MIN_HEIGHT;
  const raise = <T extends { y: number }>(item: T) => {
    const y = Math.min(item.y, highest);
    return { ...item, y, height: GRAPH.base - y };
  };
  return {
    ...raise(box),
    yStart: Math.min(box.yStart, highest),
    yEnd: Math.min(box.yEnd, highest),
    parts: box.parts?.map(raise),
  };
}

/** Where each block starts and ends, as a share of the whole workout. */
function placesOf(blocks: readonly Block[]) {
  const total = totalSeconds(blocks);
  let start = 0;
  return blocks.map((block) => {
    const from = start / total;
    start += blockSeconds(block);
    return { block, from, to: start / total };
  });
}

interface BlockPlaceProps {
  blocks: readonly Block[];
  /** The block to point out, counted from 0. */
  index: number;
  ftp: number;
}

/** The whole workout in a strip, with one block outlined and the others dimmed. */
export function BlockPlace({ blocks, index, ftp }: BlockPlaceProps) {
  const places = placesOf(blocks);
  const place = places[index];
  return (
    <div
      role="img"
      aria-label={`Where block ${index + 1} sits in the workout`}
      className={styles.place}
    >
      <svg
        viewBox={`0 ${GRAPH.top} ${WIDTH} ${PLOT}`}
        preserveAspectRatio="none"
        width="100%"
        height={PLOT_PX}
        className={styles.drawing}
      >
        {places.map(({ block, from, to }, at) => {
          const zones = zonesOfEnds(block, ftp);
          return (
            // Blocks have no identity of their own: the place in the list tells them apart.
            <g key={at} className={at === index ? undefined : styles.other}>
              <BlockShape
                block={block}
                box={raised(boxOfBlock(block, from * WIDTH, to * WIDTH, GRAPH.base, 1))}
                zones={{ start: zones.start.id, end: zones.end.id }}
                base={GRAPH.base}
              />
            </g>
          );
        })}
      </svg>
      {place === undefined ? null : (
        <span
          className={styles.outline}
          style={{
            left: `calc(${place.from * 100}% - 2px)`,
            width: `calc(${(place.to - place.from) * 100}% + 3px)`,
          }}
        />
      )}
    </div>
  );
}
