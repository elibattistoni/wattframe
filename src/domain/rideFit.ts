import type { RecordedRide } from "../platform/engine";

// FIT protocol 1.0, little endian. Fields are [profile field number, base type].
const ENUM = 0,
  U8 = 2,
  U16 = 0x84,
  U32 = 0x86,
  U32Z = 0x8c;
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
    ],
  },
  event: { id: 21, local: 1, fields: [timestamp, [0, ENUM], [1, ENUM]] },
  record: { id: 20, local: 2, fields: [timestamp, [7, U16], [4, U8], [53, U8], [3, U8]] },
  lap: { id: 19, local: 3, fields: [...summary, [25, ENUM], [39, ENUM]] },
  session: { id: 18, local: 4, fields: [...summary, [5, ENUM], [6, ENUM], [25, U16], [26, U16]] },
  activity: {
    id: 34,
    local: 5,
    fields: [timestamp, [0, U32], [1, U16], [2, ENUM], [3, ENUM], [4, ENUM]],
  },
} as const;

function width(type: number) {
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

  message(name: keyof typeof profile, ...values: (number | null)[]) {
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

function sampleAt(column: number[], index: number) {
  const value = column[index];
  if (!Number.isFinite(value) || value === undefined) throw new Error("Missing sample time");
  return value;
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
  file.message("file", 4, 255, 1, 1, seconds(start)); // activity, development manufacturer
  let row = 0;
  let previousStop = start;
  let previousWorkout = 0;
  let records = 0;
  // A resume request can be refused, cancelled, or wait for trainer control. Anchor each
  // active stretch to its first running sample and the workout clock that actually advanced.
  function stretch(stop: number, workout: number, final: boolean) {
    const active = workout - previousWorkout;
    if (active < 0 || stop < previousStop || active > stop - previousStop + 1000)
      throw new Error("Invalid ride clocks");
    const first = row;
    let anchor: number | undefined;
    while (row < rows.wallMs.length) {
      const wall = sampleAt(rows.wallMs, row);
      if (wall > stop || (!final && wall === stop && rows.state[row] !== "running")) break;
      if (wall < previousStop - 1000 || (row > 0 && wall < sampleAt(rows.wallMs, row - 1)))
        throw new Error("Invalid sample time");
      if (anchor === undefined && rows.state[row] === "running")
        anchor = wall - (sampleAt(rows.workoutMs, row) - previousWorkout);
      row++;
    }
    if (active > 0) {
      const from = Math.max(previousStop, Math.min(anchor ?? stop - active, stop - active));
      file.message("event", seconds(from), 0, 0); // timer start
      for (let i = first; i < row; i++) {
        if (rows.state[i] !== "running") continue;
        const rpm = rows.cadenceRpm[i];
        const ticks = rpm == null ? null : Math.round(rpm * 128);
        file.message(
          "record",
          seconds(Math.max(from, Math.min(sampleAt(rows.wallMs, i), from + active))),
          rows.powerW[i] ?? null,
          ticks === null ? null : Math.floor(ticks / 128),
          ticks === null ? null : ticks % 128,
          rows.heartRateBpm[i] ?? null,
        );
        records++;
      }
      file.message("event", seconds(from + active), 0, 4); // timer stop_all
    }
    previousWorkout = workout;
    previousStop = stop;
  }
  for (const event of ride.events) {
    if (event.type === "pause" || event.type === "hold")
      stretch(start + event.sessionMs, event.workoutMs, false);
  }
  stretch(end.endedWallMs, end.workoutMs, true);
  if (!records || row !== rows.wallMs.length) throw new Error("Missing ride samples");
  const finish = seconds(end.endedWallMs);
  const totals = [seconds(start), end.sessionMs, end.workoutMs];
  // One lap, one session; cycling (2), indoor cycling (6).
  file.message("lap", finish, 0, 9, 1, ...totals, 2, 6);
  file.message("session", finish, 0, 8, 1, ...totals, 2, 6, 0, 1);
  file.message("activity", finish, end.workoutMs, 1, 0, 26, 1);
  return file.finish();
}
