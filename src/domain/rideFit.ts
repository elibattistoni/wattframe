import type { RecordedRide } from "../platform/engine";

// FIT protocol 1.0, little endian. Fields are [profile field number, base type].
const ENUM = 0,
  U8 = 2,
  STRING = 7,
  U16 = 0x84,
  U32 = 0x86,
  U32Z = 0x8c;
const productName = "WattFrame";
type Field = readonly [number, number];
const timestamp = [253, U32] as const;
const summary = [
  timestamp,
  [254, U16],
  [0, ENUM],
  [1, ENUM],
  [2, U32],
  [7, U32],
  [8, U32],
  [9, U32],
] as const;
const profile = {
  file: {
    id: 0,
    local: 0,
    fields: [
      [0, ENUM],
      [1, U16],
      [2, U16],
      [3, U32Z],
      [4, U32],
      [8, STRING],
    ],
  },
  event: { id: 21, local: 1, fields: [timestamp, [0, ENUM], [1, ENUM]] },
  record: {
    id: 20,
    local: 2,
    fields: [timestamp, [7, U16], [4, U8], [53, U8], [3, U8], [6, U16], [5, U32]],
  },
  lap: { id: 19, local: 3, fields: [...summary, [25, ENUM], [39, ENUM]] },
  session: { id: 18, local: 4, fields: [...summary, [5, ENUM], [6, ENUM], [25, U16], [26, U16]] },
  activity: {
    id: 34,
    local: 5,
    fields: [timestamp, [0, U32], [1, U16], [2, ENUM], [3, ENUM], [4, ENUM]],
  },
} as const;

function width(type: number) {
  if (type === STRING) return productName.length + 1; // ends with a zero
  if (type === U32 || type === U32Z) return 4;
  return type === U16 ? 2 : 1;
}

function littleEndian(bytes: number[], value: number, size: number) {
  for (let i = 0; i < size; i++) bytes.push((value >>> (8 * i)) & 255);
}

function crc16(bytes: Uint8Array) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xa001 : 0);
  }
  return crc;
}

class ActivityFile {
  private data: number[] = [];
  private defined = new Set<number>();

  message(name: keyof typeof profile, ...values: (number | string | null)[]) {
    const { id, local, fields } = profile[name];
    if (!this.defined.has(local)) {
      this.data.push(0x40 | local, 0, 0, id, 0, fields.length);
      for (const [number, type] of fields as readonly Field[])
        this.data.push(number, width(type), type);
      this.defined.add(local);
    }
    this.data.push(local);
    for (const [i, [, type]] of fields.entries()) {
      const size = width(type);
      const invalid = type === U32Z ? 0 : 2 ** (8 * size) - 1;
      const value = values[i];
      if (typeof value === "string") {
        for (let at = 0; at < size; at++) this.data.push(value.charCodeAt(at) || 0);
        continue;
      }
      if (
        value === undefined ||
        (value !== null &&
          (!Number.isInteger(value) || value < 0 || value >= 2 ** (8 * size) || value === invalid))
      ) {
        throw new Error("Unrepresentable FIT field");
      }
      littleEndian(this.data, value ?? invalid, size);
    }
  }

  finish() {
    const header = [12, 0x10];
    littleEndian(header, 2100, 2);
    littleEndian(header, this.data.length, 4);
    header.push(0x2e, 0x46, 0x49, 0x54); // .FIT
    const bytes = new Uint8Array(header.length + this.data.length + 2);
    bytes.set(header);
    bytes.set(this.data, header.length);
    const crc = crc16(bytes.subarray(0, -2));
    new DataView(bytes.buffer).setUint16(bytes.length - 2, crc, true);
    return bytes;
  }
}

const fitEpoch = Date.UTC(1989, 11, 31);
const seconds = (wallMs: number) => Math.floor((wallMs - fitEpoch) / 1000);

function clockAt(column: number[], index: number) {
  const value = column[index];
  if (value === undefined || !Number.isFinite(value)) throw new Error("Missing sample time");
  return value;
}

/** A sensor can send a value its FIT field cannot hold (e.g. -1 W): that reading is missing. */
function measured(value: number | null | undefined, invalid: number) {
  return value != null && value >= 0 && value < invalid ? value : null;
}

/**
 * The speed (m/s) this power would give on a flat road without wind: 75 kg of rider and bike,
 * rolling resistance 0.004, drag area 0.32 m², air 1.2 kg/m³. An estimate, not a measurement.
 */
export function flatRoadSpeed(watts: number) {
  let low = 0;
  let high = 40;
  for (let i = 0; i < 30; i++) {
    const speed = (low + high) / 2;
    const needed = 0.5 * 1.2 * 0.32 * speed ** 3 + 0.004 * 75 * 9.81 * speed;
    if (needed > watts) high = speed;
    else low = speed;
  }
  return low;
}

export function encodeRideFit(ride: RecordedRide) {
  const { end, rows } = ride;
  if (
    ride.source !== "ftms" ||
    !end ||
    !rows.wallMs.length ||
    ride.droppedLines ||
    ride.unreadableFiles.length ||
    end.writeErrors ||
    end.workoutMs <= 0 ||
    end.workoutMs > end.sessionMs
  )
    throw new Error("Incomplete recording");

  // Header creation can precede trainer control. The session clock starts when the ride does.
  const start = end.endedWallMs - end.sessionMs;
  const file = new ActivityFile();
  file.message("file", 4, 255, 1, 1, seconds(start), productName); // activity, development manufacturer
  let row = 0;
  let previousStop = { wallMs: start, sessionMs: 0, workoutMs: 0 };
  let records = 0;
  let metres = 0;
  let countedMs = 0;
  // The ride's own clocks place every sample: the phone's clock can be corrected mid-ride.
  // Only the length of a pause needs it, because a resume request can be refused, cancelled,
  // or wait for trainer control: the first running sample shows when riding really resumed.
  function stretch(stop: typeof previousStop) {
    const active = stop.workoutMs - previousStop.workoutMs;
    if (active === 0) return;
    if (active < 0 || active > stop.sessionMs - previousStop.sessionMs + 1000)
      throw new Error("Invalid ride clocks");
    const first = row;
    while (rows.state[row] === "running" && clockAt(rows.workoutMs, row) <= stop.workoutMs) row++;
    const last = row;
    while (row < rows.state.length && rows.state[row] !== "running") row++;

    const latest = stop.sessionMs - active;
    let from = previousStop.sessionMs;
    if (from > 0) {
      const ridden = (i: number) => clockAt(rows.workoutMs, i) - previousStop.workoutMs;
      const resumed =
        first < last
          ? from + clockAt(rows.wallMs, first) - previousStop.wallMs - ridden(first)
          : latest;
      from = Math.max(from, Math.min(resumed, latest));
    }
    const at = (workoutMs: number) => seconds(start + from + workoutMs - previousStop.workoutMs);
    file.message("event", at(previousStop.workoutMs), 0, 0); // timer start
    for (let i = first; i < last; i++) {
      const rpm = measured(rows.cadenceRpm[i], 254.5);
      const watts = measured(rows.powerW[i], 0xffff);
      const speed = watts === null ? null : flatRoadSpeed(watts);
      const workoutMs = clockAt(rows.workoutMs, i);
      metres += ((speed ?? 0) * Math.max(0, workoutMs - countedMs)) / 1000;
      countedMs = workoutMs;
      const ticks = rpm === null ? null : Math.round(rpm * 128);
      file.message(
        "record",
        at(Math.max(previousStop.workoutMs, workoutMs)),
        watts,
        ticks === null ? null : Math.floor(ticks / 128),
        ticks === null ? null : ticks % 128,
        measured(rows.heartRateBpm[i], 0xff),
        speed === null ? null : Math.round(speed * 1000),
        Math.round(metres * 100),
      );
      records++;
    }
    file.message("event", at(stop.workoutMs), 0, 4); // timer stop_all
    previousStop = stop;
  }
  for (const event of ride.events) {
    if (event.type === "pause" || event.type === "hold") stretch(event);
  }
  stretch({ wallMs: end.endedWallMs, sessionMs: end.sessionMs, workoutMs: end.workoutMs });
  if (!records || (row < rows.state.length && clockAt(rows.workoutMs, row) > end.workoutMs))
    throw new Error("Missing ride samples");
  const finish = seconds(end.endedWallMs);
  const totals = [seconds(start), end.sessionMs, end.workoutMs, Math.round(metres * 100)];
  // One lap, one session; cycling (2), indoor cycling (6).
  file.message("lap", finish, 0, 9, 1, ...totals, 2, 6);
  file.message("session", finish, 0, 8, 1, ...totals, 2, 6, 0, 1);
  file.message("activity", finish, end.workoutMs, 1, 0, 26, 1);
  return file.finish();
}
