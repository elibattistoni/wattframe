import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryFileStore } from "../storage/fileStore";
import { SLOW_AFTER_MS, Startup } from "./Startup";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Lets the promises of a read settle. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const problem = () => screen.queryByRole("heading", { name: "WattFrame can’t read its data" });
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

test("a read that never ends shows the message after 5 seconds, not a blank screen for ever", async () => {
  const store = memoryFileStore();
  store.disk.read = () => new Promise(() => undefined);
  render(<Startup store={store} />);

  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS - 1));
  expect(problem()).toBeNull();

  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(problem()).toBeTruthy();
  expect(mainNav()).toBeNull();
});

test("a slow read that ends well after the message still opens the app", async () => {
  const store = memoryFileStore();
  const read = store.disk.read;
  let finish: () => void = () => undefined;
  store.disk.read = (name) =>
    new Promise<void>((resolve) => (finish = resolve)).then(() => read(name));
  render(<Startup store={store} />);
  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));
  expect(problem()).toBeTruthy();

  store.disk.read = read;
  finish();
  await settle();

  expect(problem()).toBeNull();
  expect(mainNav()).toBeTruthy();
});

test("Try again during a read that is still running does not start a second one beside it", async () => {
  const store = memoryFileStore({ "profile.json": '{"version":1,"ftp":205}' });
  const read = store.disk.read;
  let reads = 0;
  let finish: () => void = () => undefined;
  store.disk.read = (name) => {
    reads += 1;
    return new Promise<void>((resolve) => (finish = resolve)).then(() => read(name));
  };
  render(<Startup store={store} />);
  await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await settle();

  // The second read waits its turn: the disk has been asked once.
  expect(reads).toBe(1);
  expect(problem()).toBeNull();

  store.disk.read = read;
  finish();
  await settle();
  expect(mainNav()).toBeTruthy();
  expect(store.files.get("profile.json")).toBe('{"version":1,"ftp":205}');
});
