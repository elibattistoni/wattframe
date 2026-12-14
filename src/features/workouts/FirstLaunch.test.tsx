import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import { FirstLaunch } from "./FirstLaunch";
import { memoryFileStore } from "../../storage/fileStore";
import { emptyProfile } from "../../storage/profileFile";

function openApp(ftp: number | null) {
  const store = memoryFileStore();
  render(<App store={store} initialProfile={{ ...emptyProfile, ftp }} />);
  return store;
}

test("a new rider sees the welcome in place of the Planned list, with two steps", async () => {
  openApp(null);

  const panel = screen.getByRole("tabpanel", { name: "Planned 0" });
  expect(within(panel).getByRole("heading", { name: "Welcome to WattFrame" })).toBeTruthy();
  // The second step comes with the engine's first state, which says this build has devices.
  // Each step's name is the action, then the explanation; the number is decoration.
  await within(panel).findByRole("button", {
    name: "Connect your trainer Needed to ride. You can build workouts without it.",
  });
  expect(within(panel).getByText("Two things to set up before your first ride.")).toBeTruthy();
  expect(
    within(panel)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual([
    "1Set your FTP Your zones and watt targets are calculated from it.",
    "2Connect your trainer Needed to ride. You can build workouts without it.",
  ]);
  expect(screen.queryByText("No planned workouts yet")).toBeNull();
});

test("Connect your trainer opens the Add device sheet over the welcome", async () => {
  openApp(null);
  fireEvent.click(await screen.findByRole("button", { name: /Connect your trainer/ }));

  expect(screen.getByRole("dialog", { name: "Add device" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("heading", { name: "Welcome to WattFrame" })).toBeTruthy();
});

test("in a build without real devices the welcome has one step", () => {
  render(<FirstLaunch onSetFtp={() => {}} trainerStep={null} />);

  expect(screen.getByText("One thing to set up before you build your first workout.")).toBeTruthy();
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

test("once a trainer is added, its step says so with the trainer's name", () => {
  render(
    <FirstLaunch
      onSetFtp={() => {}}
      trainerStep={{ onConnect: () => {}, trainer: "KICKR CORE 4F2A" }}
    />,
  );

  expect(
    screen.getByRole("button", { name: "Connect your trainer Done: KICKR CORE 4F2A" }),
  ).toBeTruthy();
});

test("the Completed tab of a new rider is the usual empty one", async () => {
  openApp(null);

  fireEvent.click(await screen.findByRole("tab", { name: "Completed 0" }));

  expect(screen.getByRole("heading", { name: "No completed rides yet" })).toBeTruthy();
  // The welcome is in the Planned panel, which is hidden now.
  expect(screen.queryByRole("heading", { name: "Welcome to WattFrame" })).toBeNull();
});

test("the step opens the first-time FTP sheet: Save is off until a number is typed", () => {
  openApp(null);
  fireEvent.click(screen.getByRole("button", { name: /Set your FTP/ }));

  const sheet = screen.getByRole("dialog", { name: "Set your FTP" });
  expect(within(sheet).getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(
    true,
  );

  fireEvent.change(within(sheet).getByRole("textbox", { name: "FTP in watts" }), {
    target: { value: "200" },
  });

  const zones = within(sheet).getByRole("list", { name: "Your zones at 200 W" });
  const rows = within(zones).getAllByRole("listitem");
  expect(rows[0]?.textContent).toBe("Z1Recovery0–110 W");
  expect(rows[5]?.textContent).toBe("Z6Anaerobic241+ W");
  expect(
    within(sheet).getByRole<HTMLButtonElement>("button", { name: "Save 200 W" }).disabled,
  ).toBe(false);
});

test("after saving the FTP the welcome is gone and the empty Planned list shows", async () => {
  const store = openApp(null);
  fireEvent.click(screen.getByRole("button", { name: /Set your FTP/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "FTP in watts" }), {
    target: { value: "200" },
  });

  fireEvent.click(screen.getByRole("button", { name: "Save 200 W" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText("Welcome to WattFrame")).toBeNull();
  expect(screen.getByRole("heading", { name: "No planned workouts yet" })).toBeTruthy();
  expect(JSON.parse(store.files.get("profile.json") ?? "")).toMatchObject({ ftp: 200 });
});

test("Not now closes the sheet and the welcome stays", () => {
  const store = openApp(null);
  fireEvent.click(screen.getByRole("button", { name: /Set your FTP/ }));

  fireEvent.click(screen.getByRole("button", { name: "Not now" }));

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("heading", { name: "Welcome to WattFrame" })).toBeTruthy();
  expect(store.files.size).toBe(0);
});

test("a rider with an FTP never sees the welcome", () => {
  openApp(205);

  expect(screen.queryByText("Welcome to WattFrame")).toBeNull();
  expect(screen.getByRole("heading", { name: "No planned workouts yet" })).toBeTruthy();
});
