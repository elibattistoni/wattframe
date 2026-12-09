import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { expect, test, vi } from "vitest";
import type { RecordedRide } from "../platform/engine";
import { memoryFileStore } from "../storage/fileStore";
import { loadRideSummaries, saveRideSummaries } from "../storage/rideSummaries";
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
    setRideInfo: vi.fn(async ({ id, info }: { id: string; info: string }) => {
      const index = rides.findIndex((item) => item.id === id);
      if (index < 0) return { done: false };
      rides[index] = { ...(rides[index] as RecordedRide), info };
      return { done: true };
    }),
    deleteRide: vi.fn(async ({ id }: { id: string }) => {
      const index = rides.findIndex((item) => item.id === id);
      if (index >= 0) rides.splice(index, 1);
      return { done: true };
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

/** Renames or deletes a ride from a button, as the Completed workout view does. */
function Changer({ target, name }: { target: RecordedRide; name?: string }) {
  const { renameRide, deleteRide } = useCompletedRides();
  const [result, setResult] = useState("");
  return (
    <>
      <button
        type="button"
        onClick={() =>
          void (
            name === undefined ? deleteRide(target.id).then(() => true) : renameRide(target, name)
          )
            .then((done) => setResult(done ? "done" : "gone"))
            .catch(() => setResult("failed"))
        }
      >
        Change
      </button>
      <p>{result}</p>
    </>
  );
}

function renderChanger(source: CompletedSource, target: RecordedRide, name?: string) {
  const store = memoryFileStore();
  render(
    <ProfileProvider store={store} initial={{ ftp: 250, name: null }}>
      <CompletedRidesProvider store={store} source={source}>
        <Probe />
        <Changer target={target} name={name} />
      </CompletedRidesProvider>
    </ProfileProvider>,
  );
  return store;
}

test("a renamed ride is listed under its new name, and its kept summary has it too", async () => {
  const monday = ride(0, "Monday");
  const engine = engineOf([monday, ride(1, "Tuesday")]);
  const store = renderChanger(engine.source, monday, "Hills");
  expect(await screen.findByText("Tuesday, Monday")).toBeTruthy();
  await vi.waitFor(async () => expect((await loadRideSummaries(store)).size).toBe(2));
  const reads = engine.source.readRide.mock.calls.length;

  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  expect(await screen.findByText("done")).toBeTruthy();
  expect(await screen.findByText("Tuesday, Hills")).toBeTruthy();
  expect((await loadRideSummaries(store)).get(monday.id)?.name).toBe("Hills");
  // The kept summary was renamed in place: no ride was read whole again.
  expect(engine.source.readRide.mock.calls.length).toBe(reads);
  // The rest of the ride's info is kept.
  expect(JSON.parse(engine.rides[0]?.info ?? "")).toEqual({ version: 1, name: "Hills" });
});

test("a read that began before a rename never writes the old name back", async () => {
  const monday = ride(0, "Monday");
  const engine = engineOf([monday]);
  const store = renderChanger(engine.source, monday, "Hills");
  expect(await screen.findByText("Monday")).toBeTruthy();
  // A new read starts and waits while it reads Monday whole, with its old name.
  await saveRideSummaries(store, []);
  const release = engine.hold("read");
  act(() => engine.front());
  await vi.waitFor(() => expect(engine.source.readRide).toHaveBeenCalledTimes(2));
  const old = engine.rides[0] as RecordedRide;

  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  // The held read answers with the ride as it was before the rename.
  engine.rides[0] = old;
  release();
  expect(await screen.findByText("done")).toBeTruthy();
  await vi.waitFor(async () =>
    expect((await loadRideSummaries(store)).get(monday.id)?.name).toBe("Hills"),
  );
});

test("a new name the kept summary could not take is listed, and kept once the disk works", async () => {
  const monday = ride(0, "Monday");
  const engine = engineOf([monday]);
  const store = renderChanger(engine.source, monday, "Hills");
  expect(await screen.findByText("Monday")).toBeTruthy();
  await vi.waitFor(async () => expect((await loadRideSummaries(store)).size).toBe(1));
  const write = store.disk.write;
  store.disk.write = () => Promise.reject(new Error("disk full"));

  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  expect(await screen.findByText("done")).toBeTruthy();
  // The kept summary still has the old name, but the list does not show it.
  expect(await screen.findByText("Hills")).toBeTruthy();
  expect((await loadRideSummaries(store)).get(monday.id)?.name).toBe("Monday");

  store.disk.write = write;
  act(() => engine.front());
  await vi.waitFor(async () =>
    expect((await loadRideSummaries(store)).get(monday.id)?.name).toBe("Hills"),
  );
  expect(screen.getByText("Hills")).toBeTruthy();
});

test("a name saved after one that could not be is not overwritten by the older one", async () => {
  const monday = ride(0, "Monday");
  const engine = engineOf([monday]);
  const store = memoryFileStore();
  let target = monday;
  let name = "First";
  function Twice() {
    const { renameRide } = useCompletedRides();
    const [result, setResult] = useState("");
    return (
      <>
        <button
          type="button"
          onClick={() => void renameRide(target, name).then(() => setResult(name))}
        >
          Rename
        </button>
        <p>renamed {result}</p>
      </>
    );
  }
  render(
    <ProfileProvider store={store} initial={{ ftp: 250, name: null }}>
      <CompletedRidesProvider store={store} source={engine.source}>
        <Probe />
        <Twice />
      </CompletedRidesProvider>
    </ProfileProvider>,
  );
  expect(await screen.findByText("Monday")).toBeTruthy();
  await vi.waitFor(async () => expect((await loadRideSummaries(store)).size).toBe(1));

  // The first name reaches the engine, but neither the rename nor the read after it can save
  // the kept summaries.
  const write = store.disk.write;
  store.disk.write = () => Promise.reject(new Error("disk full"));
  fireEvent.click(screen.getByRole("button", { name: "Rename" }));
  expect(await screen.findByText("renamed First")).toBeTruthy();
  expect(await screen.findByText("First")).toBeTruthy();

  // The disk works again; a second name is saved at once.
  store.disk.write = write;
  target = engine.rides[0] as RecordedRide;
  name = "Second";
  fireEvent.click(screen.getByRole("button", { name: "Rename" }));
  expect(await screen.findByText("renamed Second")).toBeTruthy();
  expect(await screen.findByText("Second")).toBeTruthy();
  act(() => engine.front());
  await vi.waitFor(async () =>
    expect((await loadRideSummaries(store)).get(monday.id)?.name).toBe("Second"),
  );
  await vi.waitFor(() => expect(engine.source.listRides.mock.calls.length).toBeGreaterThan(3));
  expect(screen.getByText("Second")).toBeTruthy();
  expect((await loadRideSummaries(store)).get(monday.id)?.name).toBe("Second");
});

test("a ride that is gone is not renamed", async () => {
  const monday = ride(0, "Monday");
  const engine = engineOf([]);
  renderChanger(engine.source, monday, "Hills");
  expect(await screen.findByText("none")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  expect(await screen.findByText("gone")).toBeTruthy();
});

test("a name that could not be written leaves the list as it was", async () => {
  const monday = ride(0, "Monday");
  const engine = engineOf([monday]);
  engine.source.setRideInfo.mockRejectedValueOnce(new Error("disk full"));
  renderChanger(engine.source, monday, "Hills");
  expect(await screen.findByText("Monday")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  expect(await screen.findByText("failed")).toBeTruthy();
  expect(screen.getByText("Monday")).toBeTruthy();
});

test("a deleted ride leaves the list, and the last one leaves it empty", async () => {
  const monday = ride(0, "Monday");
  const engine = engineOf([monday]);
  const store = renderChanger(engine.source, monday);
  expect(await screen.findByText("Monday")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  expect(await screen.findByText("none")).toBeTruthy();
  await vi.waitFor(async () => expect((await loadRideSummaries(store)).size).toBe(0));
});

test("a ride that could not be removed is said so, and stays listed", async () => {
  const monday = ride(0, "Monday");
  const engine = engineOf([monday]);
  engine.source.deleteRide.mockResolvedValueOnce({ done: false });
  renderChanger(engine.source, monday);
  expect(await screen.findByText("Monday")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  expect(await screen.findByText("failed")).toBeTruthy();
  expect(screen.getByText("Monday")).toBeTruthy();
});
