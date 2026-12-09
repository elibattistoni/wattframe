/**
 * The six power zones. Each zone ends at a share of the FTP; the next one starts 1 W above.
 * The limits are data, so a later release can let the rider change them.
 */
export type ZoneId = 1 | 2 | 3 | 4 | 5 | 6;

export interface Zone {
  id: ZoneId;
  name: string;
  /** The top of the zone in % of FTP; null for the last zone, which has no top. */
  upTo: number | null;
}

export const ZONES: readonly Zone[] = [
  { id: 1, name: "Recovery", upTo: 55 },
  { id: 2, name: "Endurance", upTo: 75 },
  { id: 3, name: "Tempo", upTo: 90 },
  { id: 4, name: "Threshold", upTo: 105 },
  { id: 5, name: "VO2max", upTo: 120 },
  { id: 6, name: "Anaerobic", upTo: null },
];

export interface ZoneRange {
  zone: Zone;
  /** First watt of the zone. */
  from: number;
  /** Last watt of the zone; null for the last zone. */
  to: number | null;
}

/** The watt range of each zone for an FTP. Limits are rounded to whole watts, halves up. */
export function zoneRanges(ftp: number): ZoneRange[] {
  let from = 0;
  return ZONES.map((zone) => {
    // Multiply before dividing: 210 × 55 / 100 is exactly 115.5, 210 × 0.55 is not.
    const to = zone.upTo === null ? null : Math.round((ftp * zone.upTo) / 100);
    const range = { zone, from, to };
    if (to !== null) from = to + 1;
    return range;
  });
}

/**
 * The zone a free ride's step is labelled with (`Z1` … `Z6`: a zone tile or a ±5 W step);
 * null for any other label (`warm-up`, `cool-down`, a block's index in a plan).
 */
export function zoneOfLabel(label: string): ZoneId | null {
  const match = /^Z([1-6])$/.exec(label);
  return match ? (Number(match[1]) as ZoneId) : null;
}

/** "114–154", or "247+" for the last zone. */
export function formatRange({ from, to }: ZoneRange): string {
  return to === null ? `${from}+` : `${from}–${to}`;
}
