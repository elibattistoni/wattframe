import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryFileStore } from "../storage/fileStore";
import { SLOW_AFTER_MS, Startup } from "./Startup";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Lets the promises of a read settle. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const problem = () => screen.queryByRole("heading", { name: "WattFrame can’t read its data" });
const stillReading = () =>
  screen.queryByRole("heading", { name: "WattFrame is still reading its data" });
const tryAgain = () => screen.queryByRole("button", { name: "Try again" });
const mainNav = () => screen.queryByRole("navigation", { name: "Main" });

test("the app opens once the saved profile is read", async () => {
  render(<Startup store={memoryFileStore({ "profile.json": '{"version":1,"ftp":205}' })} />);
  expect(mainNav()).toBeNull();

  await settle();

  expect(mainNav()).toBeTruthy();
  expect(screen.queryByText("Welcome to WattFrame")).toBeNull();
  expect(problem()).toBeNull();
});

test("if the storage cannot be read, the app says so and does not open as for a new rider", async () => {
  const store = memoryFileStore({ "profile.json": '{"version":1,"ftp":205}' });
  const read = store.disk.read;
  store.disk.read = () => Promise.reject(new Error("the disk failed"));
  render(<Startup store={store} />);

  await settle();

  expect(problem()).toBeTruthy();
  expect(mainNav()).toBeNull();

  // "Try again" reads again; the data is as it was.
  store.disk.read = read;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await settle();

  expect(problem()).toBeNull();
  expect(mainNav()).toBeTruthy();
  expect(store.files.get("profile.json")).toBe('{"version":1,"ftp":205}');
});

test("a failed read of the Ride ready view's last tab does not keep the app closed", async () => {
  const store = memoryFileStore({
    "profile.json": '{"version":1,"ftp":205}',
    "ride.json": '{"version":1,"mode":"plan"}',
  });
  const read = store.disk.read;
  store.disk.read = (name) =>
    name.startsWith("ride.json") ? Promise.reject(new Error("the disk failed")) : read(name);
  render(<Startup store={store} />);

  await settle();

  expect(problem()).toBeNull();
  expect(mainNav()).toBeTruthy();
  expect(store.files.get("ride.json")).toBe('{"version":1,"mode":"plan"}');
});

test("a read that never ends says so after 5 seconds, with no button that could do nothing", async () => {
  const store = memoryFileStore();
  let reads = 0;
  store.disk.read = () => {
    reads += 1;
    return new Promise(() => undefined);
  };
  render(<Startup store={store} />);

  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS - 1));
  expect(stillReading()).toBeNull();

  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(stillReading()).toBeTruthy();
  expect(tryAgain()).toBeNull();
  expect(problem()).toBeNull();
  expect(mainNav()).toBeNull();

  // However long it lasts, the disk is asked once and the message stays.
  await act(() => vi.advanceTimersByTimeAsync(10 * SLOW_AFTER_MS));
  expect(reads).toBe(1);
  expect(stillReading()).toBeTruthy();
});

/** A store whose first disk read waits until it is told to go on or to fail. */
function slowStore(files: Record<string, string>) {
  const store = memoryFileStore(files);
  const read = store.disk.read;
  let go: () => void = () => undefined;
  let stop: (error: Error) => void = () => undefined;
  store.disk.read = (name) => {
    store.disk.read = read;
    return new Promise<void>((resolve, reject) => {
      go = resolve;
      stop = reject;
    }).then(() => read(name));
  };
  return { store, succeed: () => go(), fail: () => stop(new Error("the disk failed")) };
}

test("a slow read that ends well after the message still opens the app", async () => {
  const { store, succeed } = slowStore({ "profile.json": '{"version":1,"ftp":205}' });
  render(<Startup store={store} />);
  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));
  expect(stillReading()).toBeTruthy();

  succeed();
  await settle();

  expect(stillReading()).toBeNull();
  expect(mainNav()).toBeTruthy();
  expect(screen.queryByText("Welcome to WattFrame")).toBeNull();
});

test("a slow read that then fails offers Try again, and that read can succeed", async () => {
  const { store, fail } = slowStore({ "profile.json": '{"version":1,"ftp":205}' });
  render(<Startup store={store} />);
  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));
  expect(tryAgain()).toBeNull();

  fail();
  await settle();
  expect(problem()).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await settle();

  expect(problem()).toBeNull();
  expect(mainNav()).toBeTruthy();
  expect(store.files.get("profile.json")).toBe('{"version":1,"ftp":205}');
});
