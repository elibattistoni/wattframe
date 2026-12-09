import { act, render, screen } from "@testing-library/react";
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
import { ProfileProvider } from "./ProfileContext";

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
    addListener: vi.fn((_event: "rideEnded", listener: () => void) => {
      listeners.push(listener);
      return Promise.resolve({
        remove: () => {
          listeners.splice(listeners.indexOf(listener), 1);
          return Promise.resolve();
        },
      });
    }),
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
  await act(async () => {
    engine.end(ride(1, "Tuesday"));
    release();
    await Promise.resolve();
  });
  expect(await screen.findByText("Tuesday, Monday")).toBeTruthy();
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
