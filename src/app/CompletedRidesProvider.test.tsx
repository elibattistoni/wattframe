import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { expect, test, vi } from "vitest";
import type { RecordedRide } from "../platform/engine";
import { memoryFileStore } from "../storage/fileStore";
import { loadRideSummaries } from "../storage/rideSummaries";
import { entryOf, recordedRide } from "../test/recordedRide";
import {
  CompletedRidesProvider,
  useCompletedRides,
  type CompletedSource,
} from "./CompletedRidesContext";
import { ProfileProvider, useProfile } from "./ProfileContext";

const ride = (day: number, name: string) =>
  recordedRide([{ seconds: 60, watts: 160 }], {
    startedWallMs: Date.UTC(2026, 11, 1 + day, 17),
    name,
  });

/** A promise and the function that settles it. */
function later<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (settle = resolve));
  return { promise, settle };
}

/**
 * An engine whose rides can change, and whose answers can be held: `hold.list` or
 * `hold.read` makes the next call of that kind wait until it is released.
 */
function engineOf(initial: RecordedRide[]) {
  const rides = [...initial];
  const listeners: (() => void)[] = [];
  const frontListeners: (() => void)[] = [];
  /** While set, a new listener's handle waits for it: Capacitor answers it later. */
  let handleWait: Promise<undefined> | null = null;
  const listen = (list: (() => void)[], listener: () => void) => {
    list.push(listener);
    const handle = {
      remove: () => {
        list.splice(list.indexOf(listener), 1);
        return Promise.resolve();
      },
    };
    const wait = handleWait;
    return wait ? wait.then(() => handle) : Promise.resolve(handle);
  };
  const held = {
    list: null as null | Promise<undefined>,
    read: null as null | Promise<undefined>,
  };
  const source = {
    listRides: vi.fn(async () => {
      const snapshot = [...rides].sort((a, b) => b.startedWallMs - a.startedWallMs).map(entryOf);
      const wait = held.list;
      held.list = null;
      if (wait) await wait;
      return { rides: snapshot };
    }),
    readRide: vi.fn(async ({ id }: { id: string }) => {
      const wait = held.read;
      held.read = null;
      if (wait) await wait;
      return { ride: rides.find((item) => item.id === id) ?? null };
    }),
    addListener: vi.fn((_event: "rideEnded", listener: () => void) => listen(listeners, listener)),
    onFront: vi.fn((listener: () => void) => listen(frontListeners, listener)),
  } satisfies CompletedSource;
  return {
    source,
    rides,
    listeners,
    /** The next call of [kind] waits until the returned function is called. */
    hold(kind: "list" | "read") {
      const { promise, settle } = later<undefined>();
      held[kind] = promise;
      return () => settle(undefined);
    },
    /** New listeners get their handles only when the returned function is called. */
    holdHandles() {
      const { promise, settle } = later<undefined>();
      handleWait = promise;
      return () => {
        handleWait = null;
        settle(undefined);
      };
    },
    /** The app comes back to the front. */
    front() {
      for (const listener of [...frontListeners]) listener();
    },
    /** A ride is recorded without its end being reported: the web view was paused. */
    recordQuietly(recorded: RecordedRide) {
      rides.push(recorded);
    },
    /** A ride ends: it is recorded, then the end is reported. */
    end(recorded: RecordedRide) {
      rides.push(recorded);
      for (const listener of [...listeners]) listener();
    },
  };
}

function Probe({ follow = true }: { follow?: boolean }) {
  const { completed, follow: followRides, reload } = useCompletedRides();
  useEffect(() => (follow ? followRides() : reload()), [follow, followRides, reload]);
  return (
    <p>
      {completed.status === "ready"
        ? completed.rides.map((item) => item.name).join(", ") || "none"
        : completed.status}
    </p>
  );
}

/** The category of the ride without an FTP, as the list shows it. */
function CategoryProbe() {
  const { completed } = useCompletedRides();
  const noFtp =
    completed.status === "ready" ? completed.rides.find((item) => item.name === "No FTP") : null;
  return <p>{noFtp ? `category ${noFtp.category}` : "no category"}</p>;
}

function renderWith(source: CompletedSource, store = memoryFileStore()) {
  render(
    <ProfileProvider store={store} initial={{ ftp: 250, name: null }}>
      <CompletedRidesProvider store={store} source={source}>
        <Probe />
      </CompletedRidesProvider>
    </ProfileProvider>,
  );
  return store;
}

test("a ride that ends while the list is open is listed", async () => {
  const engine = engineOf([ride(0, "Monday")]);
  renderWith(engine.source);
  expect(await screen.findByText("Monday")).toBeTruthy();

  act(() => engine.end(ride(1, "Tuesday")));
  expect(await screen.findByText("Tuesday, Monday")).toBeTruthy();
});

test("a ride that ends while the rides are being read is listed after", async () => {
  const engine = engineOf([ride(0, "Monday")]);
  // The first list is taken before the ride ends, and answers after.
  const release = engine.hold("list");
  renderWith(engine.source);
  await vi.waitFor(() => expect(engine.source.listRides).toHaveBeenCalledTimes(1));

  act(() => engine.end(ride(1, "Tuesday")));
  release();
  expect(await screen.findByText("Tuesday, Monday")).toBeTruthy();
  expect(engine.source.listRides).toHaveBeenCalledTimes(2);
});

test("an older read never writes the kept summaries over a newer one", async () => {
  const engine = engineOf([ride(0, "Monday")]);
  // The first read waits while it reads Monday whole.
  const release = engine.hold("read");
  const store = renderWith(engine.source);
  await vi.waitFor(() => expect(engine.source.readRide).toHaveBeenCalledTimes(1));

  act(() => engine.end(ride(1, "Tuesday")));
  release();
  expect(await screen.findByText("Tuesday, Monday")).toBeTruthy();
  await vi.waitFor(async () => expect((await loadRideSummaries(store)).size).toBe(2));
  // Each ride was read whole once.
  expect(engine.source.readRide.mock.calls.map(([request]) => request.id).sort()).toEqual(
    engine.rides.map((item) => item.id).sort(),
  );
});

test("the list stops following when the view closes", async () => {
  const engine = engineOf([]);
  const store = memoryFileStore();
  const view = render(
    <ProfileProvider store={store} initial={{ ftp: 250, name: null }}>
      <CompletedRidesProvider store={store} source={engine.source}>
        <Probe />
      </CompletedRidesProvider>
    </ProfileProvider>,
  );
  expect(await screen.findByText("none")).toBeTruthy();
  expect(engine.listeners).toHaveLength(1);

  view.unmount();
  await vi.waitFor(() => expect(engine.listeners).toHaveLength(0));
});

test("a ride recorded while the app was away is listed when it comes back to the front", async () => {
  const engine = engineOf([ride(0, "Monday")]);
  renderWith(engine.source);
  expect(await screen.findByText("Monday")).toBeTruthy();

  // The end was sent while the web view was paused, and lost.
  engine.recordQuietly(ride(1, "Tuesday"));
  act(() => engine.front());
  expect(await screen.findByText("Tuesday, Monday")).toBeTruthy();
});

/** A view that follows the rides; the rider's FTP can be changed from it. */
function FtpProbe() {
  const { saveFtp } = useProfile();
  return (
    <button type="button" onClick={() => void saveFtp(400)}>
      FTP 400
    </button>
  );
}

test("a listener of a closed subscription never replaces a newer result", async () => {
  const engine = engineOf([
    recordedRide([{ seconds: 120, watts: 160 }], { name: "No FTP", ftp: null }),
  ]);
  const store = memoryFileStore();
  render(
    <ProfileProvider store={store} initial={{ ftp: 250, name: null }}>
      <CompletedRidesProvider store={store} source={engine.source}>
        <Probe />
        <CategoryProbe />
        <FtpProbe />
      </CompletedRidesProvider>
    </ProfileProvider>,
  );
  // At 250 W, 160 W is Endurance (Z2).
  expect(await screen.findByText("category 2")).toBeTruthy();

  // The FTP changes: the view follows again. The old listeners are removed only once their
  // handles arrive, and Capacitor is slow to answer the new ones.
  const releaseHandles = engine.holdHandles();
  fireEvent.click(screen.getByRole("button", { name: "FTP 400" }));
  // At 400 W, 160 W is Recovery (Z1).
  expect(await screen.findByText("category 1")).toBeTruthy();

  // An end reaches every listener still registered, the old ones included.
  act(() => engine.end(recordedRide([{ seconds: 60, watts: 100 }], { name: "Short", ftp: 250 })));
  releaseHandles();
  await vi.waitFor(() => expect(engine.source.listRides.mock.calls.length).toBeGreaterThan(2));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  // The ride without an FTP is still worked out at the FTP of now.
  expect(screen.getByText("category 1")).toBeTruthy();
  expect(engine.listeners).toHaveLength(1);
});
