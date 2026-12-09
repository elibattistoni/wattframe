import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import { memoryFileStore } from "../../storage/fileStore";
import { emptyProfile } from "../../storage/profileFile";

function openApp(ftp: number | null) {
  const store = memoryFileStore();
  render(<App store={store} initialProfile={{ ...emptyProfile, ftp }} />);
  return store;
}

test("a new rider sees the welcome in place of the Planned list, with one step", () => {
  openApp(null);

  const panel = screen.getByRole("tabpanel", { name: "Planned 0" });
  expect(within(panel).getByRole("heading", { name: "Welcome to WattFrame" })).toBeTruthy();
  // One step. Its name is the action, then the explanation; the "1" is decoration, not read out.
  expect(within(panel).getAllByRole("button")).toHaveLength(1);
  expect(
    within(panel).getByRole("button", {
      name: "Set your FTP Your zones and watt targets are calculated from it.",
    }),
  ).toBeTruthy();
  expect(screen.queryByText("No planned workouts yet")).toBeNull();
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
