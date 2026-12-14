import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { RideSettingsProvider } from "../../app/RideSettingsContext";
import type { NotificationState } from "../../platform/alertSound";
import { memoryFileStore } from "../../storage/fileStore";
import { defaultRideSettings } from "../../storage/rideFile";
import { useRideAlertsGate } from "./RideAlertsSheet";

// Android, faked: each call waits until the test answers it.
const fake = vi.hoisted(() => ({
  getNotifications: vi.fn(),
  askNotifications: vi.fn(),
}));

vi.mock("../../platform/alertSound", () => ({
  alerts: { getNotifications: fake.getNotifications, askNotifications: fake.askNotifications },
}));

afterEach(() => {
  cleanup();
  fake.getNotifications.mockReset();
  fake.askNotifications.mockReset();
});

const NEVER_ASKED: NotificationState = { askable: true, permission: "prompt", enabled: false };
const GRANTED: NotificationState = { askable: true, permission: "granted", enabled: true };

/** A deferred answer from Android. */
function later<T>() {
  let answer!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (answer = resolve));
  return { promise, answer };
}

/** A start button behind the gate; each tap's answer lands in `answers`. */
function StartButton({ answers }: { answers: boolean[] }) {
  const gate = useRideAlertsGate(false);
  return (
    <>
      <button
        type="button"
        onClick={() =>
          void Promise.resolve(gate.beforeStart()).then((start) => answers.push(start))
        }
      >
        Start
      </button>
      {gate.sheet}
    </>
  );
}

function renderGate(asked = false) {
  const answers: boolean[] = [];
  const view = render(
    <RideSettingsProvider
      store={memoryFileStore()}
      initial={{ ...defaultRideSettings, rideAlertsAsked: asked }}
    >
      <StartButton answers={answers} />
    </RideSettingsProvider>,
  );
  return { answers, ...view };
}

const flush = () => act(async () => {});

test("a view that goes while Android is read starts nothing", async () => {
  const read = later<NotificationState>();
  fake.getNotifications.mockReturnValue(read.promise);
  const { answers, unmount } = renderGate();
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  unmount();
  read.answer(GRANTED);
  await flush();
  expect(answers).toEqual([false]);
});

test("a view that goes while the sheet is open starts nothing", async () => {
  fake.getNotifications.mockResolvedValue(NEVER_ASKED);
  const { answers, unmount } = renderGate();
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  await flush();
  expect(screen.getByRole("dialog", { name: "Ride alerts" })).toBeTruthy();
  unmount();
  await flush();
  expect(answers).toEqual([false]);
});

test("while Android's dialog is open after Continue, a second tap starts nothing", async () => {
  fake.getNotifications.mockResolvedValue(NEVER_ASKED);
  const dialog = later<NotificationState>();
  fake.askNotifications.mockReturnValue(dialog.promise);
  const { answers } = renderGate();
  const start = screen.getByRole("button", { name: "Start" });
  fireEvent.click(start);
  await flush();
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Ride alerts" })).getByRole("button", {
      name: "Continue",
    }),
  );
  await flush();
  // The sheet is marked asked, so a new start would skip it: the start on its way still counts.
  fireEvent.click(start);
  await flush();
  expect(answers).toEqual([false]);
  dialog.answer(GRANTED);
  await flush();
  expect(answers).toEqual([false, true]);
});

test("Close starts nothing, and the sheet comes again at the next start", async () => {
  fake.getNotifications.mockResolvedValue(NEVER_ASKED);
  const { answers } = renderGate();
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  await flush();
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Ride alerts" })).getByRole("button", {
      name: "Close",
    }),
  );
  await flush();
  expect(answers).toEqual([false]);
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  await flush();
  expect(screen.getByRole("dialog", { name: "Ride alerts" })).toBeTruthy();
});
