import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { App } from "../../App";
import { listenToSystemBack } from "../../platform/systemBack";
import { memoryFileStore } from "../../storage/fileStore";

function openProfile(ftp: number | null, name: string | null = null) {
  const store = memoryFileStore();
  const view = render(<App store={store} initialProfile={{ ftp, name }} />);
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name: "Profile" }));
  return { store, ...view };
}

const savedFtp = (store: ReturnType<typeof memoryFileStore>) => {
  const text = store.files.get("profile.json");
  return text === undefined ? undefined : (JSON.parse(text) as { ftp: number }).ftp;
};
const zoneTexts = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((item) => item.textContent);
const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "FTP in watts" });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const currentDestination = () =>
  within(screen.getByRole("navigation", { name: "Main" }))
    .getAllByRole("button")
    .find((button) => button.getAttribute("aria-current") === "page")?.textContent;

test("with an FTP, Profile shows it and the six zones it gives", () => {
  openProfile(205);

  expect(screen.getByRole("heading", { level: 2, name: "FTP" })).toBeTruthy();
  expect(screen.getByText("205")).toBeTruthy();
  const zones = screen.getByRole("list", { name: "Power zones at 205 W FTP" });
  expect(zoneTexts(zones)).toEqual([
    "Z10–113",
    "Z2114–154",
    "Z3155–185",
    "Z4186–215",
    "Z5216–246",
    "Z6247+",
  ]);
});

test("without an FTP, Profile says so and offers to set it", () => {
  openProfile(null);

  expect(screen.getByText("Not set")).toBeTruthy();
  expect(screen.queryByRole("list")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Set FTP" }));

  const sheet = screen.getByRole("dialog", { name: "Set your FTP" });
  expect(within(sheet).getByText("Your threshold power, in watts")).toBeTruthy();
  expect(field().value).toBe("");
  expect(within(sheet).getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(
    true,
  );
  expect(within(sheet).getByRole("button", { name: "Not now" })).toBeTruthy();
  // Nothing to step from, and no FTP is made up.
  expect(screen.getByRole<HTMLButtonElement>("button", { name: /Increase FTP/ }).disabled).toBe(
    true,
  );
});

test("setting the FTP the first time saves it and shows the zones", async () => {
  const { store } = openProfile(null);
  fireEvent.click(screen.getByRole("button", { name: "Set FTP" }));

  type("205");
  // The first time there is nothing to compare with: only the new ranges.
  expect(zoneTexts(screen.getByRole("list", { name: "Your zones at 205 W" }))[0]).toBe(
    "Z1Recovery0–113 W",
  );
  fireEvent.click(screen.getByRole("button", { name: "Save 205 W" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(savedFtp(store)).toBe(205);
  expect(screen.getByRole("list", { name: "Power zones at 205 W FTP" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Edit FTP" })).toBeTruthy();
});

test("the Edit FTP sheet shows the zones before and after, and saves the new FTP", async () => {
  const { store } = openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));

  const sheet = screen.getByRole("dialog", { name: "Edit FTP" });
  expect(within(sheet).getByText("Now 205 W")).toBeTruthy();
  expect(field().value).toBe("205");

  const plus = screen.getByRole("button", { name: "Increase FTP by 1 watt" });
  for (let step = 0; step < 5; step += 1) fireEvent.click(plus);
  fireEvent.click(screen.getByRole("button", { name: "Decrease FTP by 1 watt" }));
  fireEvent.click(plus);

  expect(field().value).toBe("210");
  expect(zoneTexts(screen.getByRole("list", { name: "Your zones at 210 W" }))).toEqual([
    "Z1Recovery0–113becomes0–116 W",
    "Z2Endurance114–154becomes117–158 W",
    "Z3Tempo155–185becomes159–189 W",
    "Z4Threshold186–215becomes190–221 W",
    "Z5VO2max216–246becomes222–252 W",
    "Z6Anaerobic247+becomes253+ W",
  ]);

  fireEvent.click(screen.getByRole("button", { name: "Save 210 W" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(savedFtp(store)).toBe(210);
  expect(screen.getByText("210")).toBeTruthy();
});

test("the field takes digits only", () => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));

  type("2x2 0W");

  expect(field().value).toBe("220");
  expect(screen.getByRole("button", { name: "Save 220 W" })).toBeTruthy();
});

test.each(["49", "601", ""])("an FTP of %j cannot be saved", (text) => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));

  type(text);

  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
  if (text !== "") {
    expect(screen.getByText("Enter a number from 50 to 600.")).toBeTruthy();
    expect(field().getAttribute("aria-invalid")).toBe("true");
  }
  // The current zones stay; the new ones are not known.
  expect(zoneTexts(screen.getByRole("list", { name: "Your zones" }))[0]).toBe(
    "Z1Recovery0–113becomes—not known yet",
  );
});

test("the steps stop at 50 and 600 W", () => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
  const minus = screen.getByRole<HTMLButtonElement>("button", { name: /Decrease FTP/ });
  const plus = screen.getByRole<HTMLButtonElement>("button", { name: /Increase FTP/ });

  type("50");
  expect(minus.disabled).toBe(true);
  type("600");
  expect(plus.disabled).toBe(true);
  // From outside the limits, a step comes back to the nearest limit.
  type("700");
  fireEvent.click(minus);
  expect(field().value).toBe("600");
});

test("Cancel, a tap outside and system back close the sheet without saving", () => {
  const stopListening = listenToSystemBack();
  const { store } = openProfile(205);
  const ways = [
    () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
    // A tap outside the sheet lands on the dialog, which covers the screen.
    () => fireEvent.click(screen.getByRole("dialog")),
    () => fireEvent.keyDown(window, { key: "Escape" }),
  ];

  for (const close of ways) {
    fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
    type("300");
    close();
    expect(screen.queryByRole("dialog")).toBeNull();
  }

  expect(savedFtp(store)).toBeUndefined();
  expect(screen.getByText("205")).toBeTruthy();
  // Back closed the sheet and went no further.
  expect(currentDestination()).toBe("Profile");
  stopListening();
});

const grip = () => screen.getByRole("heading", { name: "Edit FTP" }).parentElement as HTMLElement;

test("dragging the sheet down far enough closes it; a short or cancelled drag does not", () => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));

  fireEvent.pointerDown(grip(), { pointerId: 1, clientY: 300 });
  fireEvent.pointerMove(grip(), { pointerId: 1, clientY: 340 });
  fireEvent.pointerUp(grip(), { pointerId: 1, clientY: 340 });
  expect(screen.getByRole("dialog")).toBeTruthy();

  fireEvent.pointerDown(grip(), { pointerId: 1, clientY: 300 });
  fireEvent.pointerMove(grip(), { pointerId: 1, clientY: 400 });
  fireEvent.pointerCancel(grip(), { pointerId: 1, clientY: 400 });
  fireEvent.pointerUp(grip(), { pointerId: 1, clientY: 400 });
  expect(screen.getByRole("dialog")).toBeTruthy();

  fireEvent.pointerDown(grip(), { pointerId: 1, clientY: 300 });
  fireEvent.pointerMove(grip(), { pointerId: 1, clientY: 400 });
  fireEvent.pointerUp(grip(), { pointerId: 1, clientY: 400 });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a second finger does not turn a small move into a swipe", () => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));

  // The first finger moves 20 px; a second one lands 200 px higher and lifts.
  fireEvent.pointerDown(grip(), { pointerId: 1, clientY: 300 });
  fireEvent.pointerDown(grip(), { pointerId: 2, clientY: 100 });
  fireEvent.pointerMove(grip(), { pointerId: 1, clientY: 320 });
  fireEvent.pointerUp(grip(), { pointerId: 2, clientY: 100 });
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.pointerUp(grip(), { pointerId: 1, clientY: 320 });

  expect(screen.getByRole("dialog")).toBeTruthy();
});

test("the sheet opens as a modal dialog with the focus on it", () => {
  openProfile(205);
  const edit = screen.getByRole("button", { name: "Edit FTP" });
  edit.focus();
  fireEvent.click(edit);

  const dialog = screen.getByRole<HTMLDialogElement>("dialog", { name: "Edit FTP" });
  expect(dialog.open).toBe(true);
  expect(dialog.contains(document.activeElement)).toBe(true);
  // Not on the field: that would open the keyboard over the zones.
  expect(document.activeElement).not.toBe(field());
});

test("while a save is running the sheet cannot be dismissed or changed, and it closes when the save is done", async () => {
  const stopListening = listenToSystemBack();
  const { store } = openProfile(205);
  const write = store.write;
  let finish: () => void = () => undefined;
  let writes = 0;
  store.write = (...file) => {
    writes += 1;
    return new Promise<void>((resolve) => (finish = resolve)).then(() => write(...file));
  };
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
  type("210");

  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save 210 W" });
  const select = vi.spyOn(field(), "select");
  fireEvent.focus(field());
  fireEvent.click(save);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(select).not.toHaveBeenCalled();
  fireEvent.click(save);
  fireEvent.submit(field());

  // Every way out is closed, and so is the form.
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.click(screen.getByRole("dialog"));
  fireEvent.pointerDown(grip(), { pointerId: 1, clientY: 300 });
  fireEvent.pointerUp(grip(), { pointerId: 1, clientY: 500 });
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(currentDestination()).toBe("Profile");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true);
  expect(save.disabled).toBe(true);
  expect(field().readOnly).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: /Increase FTP/ }).disabled).toBe(
    true,
  );

  // The write has started (saves are queued, so it starts a moment after the tap).
  await waitFor(() => expect(writes).toBe(1));
  finish();

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(writes).toBe(1);
  expect(savedFtp(store)).toBe(210);
  stopListening();
});

const askToClose = () =>
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
/** What the browser does when it is asked to close a dialog twice in a row. */
function closeByItself() {
  const dialog = screen.getByRole<HTMLDialogElement>("dialog");
  dialog.close();
  fireEvent(dialog, new Event("close"));
}

test("when the browser asks to close the dialog, the sheet closes the safe way", () => {
  const { store } = openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
  type("210");

  expect(askToClose()).toBe(false);

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(store.files.size).toBe(0);
});

test("when the browser closes the dialog by itself, the app follows and the sheet opens again", () => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));

  closeByItself();
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
  expect(screen.getByRole<HTMLDialogElement>("dialog", { name: "Edit FTP" }).open).toBe(true);
});

test("a close that belongs to an earlier opening of the dialog is ignored", () => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));

  fireEvent(screen.getByRole("dialog"), new Event("close"));

  expect(screen.getByRole<HTMLDialogElement>("dialog").open).toBe(true);
});

test("while a save is running the browser cannot close the dialog either", async () => {
  const { store } = openProfile(205);
  const write = store.write;
  let finish: (() => void) | null = null;
  store.write = (...file) =>
    new Promise<void>((resolve) => (finish = resolve)).then(() => write(...file));
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
  type("210");
  fireEvent.click(screen.getByRole("button", { name: "Save 210 W" }));
  await waitFor(() => expect(finish).not.toBeNull());

  askToClose();
  expect(screen.getByRole<HTMLDialogElement>("dialog").open).toBe(true);
  // jsdom's stand-in removes the dialog from the accessibility tree while closed.
  const dialog = screen.getByRole<HTMLDialogElement>("dialog");
  dialog.close();
  fireEvent(dialog, new Event("close"));
  expect(dialog.open).toBe(true);
  expect(dialog.isConnected).toBe(true);

  (finish as unknown as () => void)();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(savedFtp(store)).toBe(210);
});

test("after a save that failed, the same sheet can save again", async () => {
  const { store } = openProfile(205);
  const write = store.write;
  store.write = () => Promise.reject(new Error("disk full"));
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
  type("210");
  fireEvent.click(screen.getByRole("button", { name: "Save 210 W" }));
  await screen.findByRole("alert");

  store.write = write;
  fireEvent.click(screen.getByRole("button", { name: "Save 210 W" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(savedFtp(store)).toBe(210);
});

test("if the FTP cannot be saved, the sheet stays open and says so", async () => {
  const { store } = openProfile(205);
  store.write = () => Promise.reject(new Error("disk full"));
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
  type("220");

  fireEvent.click(screen.getByRole("button", { name: "Save 220 W" }));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "The FTP could not be saved. Try again.",
  );
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("205")).toBeTruthy();
});

const nameField = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
const savedName = (store: ReturnType<typeof memoryFileStore>) =>
  (JSON.parse(store.files.get("profile.json") ?? "{}") as { name?: string | null }).name;

test("without a name, Profile says so and offers to add one", () => {
  openProfile(205);

  const section = screen.getByRole("region", { name: "Name" });
  expect(within(section).getByText("No name yet")).toBeTruthy();
  expect(within(section).getByRole("button", { name: "Add name" })).toBeTruthy();
});

test("the Edit name sheet opens on the field, saves the trimmed name and shows it", async () => {
  const { store } = openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Add name" }));

  expect(screen.getByRole("dialog", { name: "Edit name" })).toBeTruthy();
  expect(document.activeElement).toBe(nameField());

  fireEvent.change(nameField(), { target: { value: "  Elisa " } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(savedName(store)).toBe("Elisa");
  const section = screen.getByRole("region", { name: "Name" });
  expect(within(section).getByText("Elisa")).toBeTruthy();
  expect(within(section).getByText("E")).toBeTruthy();
  expect(within(section).getByRole("button", { name: "Edit name" })).toBeTruthy();
  // The FTP is untouched by saving the name.
  expect(savedFtp(store)).toBe(205);
});

test("the sheet starts from the saved name; saving it empty removes the name", async () => {
  const { store } = openProfile(205, "Elisa");
  fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
  expect(nameField().value).toBe("Elisa");

  fireEvent.change(nameField(), { target: { value: "   " } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(savedName(store)).toBeNull();
  expect(screen.getByText("No name yet")).toBeTruthy();
});

test("Cancel leaves the name as it was", () => {
  const { store } = openProfile(205, "Elisa");
  fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
  fireEvent.change(nameField(), { target: { value: "Someone else" } });

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Elisa")).toBeTruthy();
  expect(store.files.size).toBe(0);
});

test("the name field takes 40 characters as a reader counts them, and no more", async () => {
  const { store } = openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Add name" }));
  // 40 characters ending in an emoji, which is two units in a JavaScript string.
  const full = `${"x".repeat(39)}🚴`;

  fireEvent.change(nameField(), { target: { value: full } });
  expect(nameField().value).toBe(full);
  fireEvent.change(nameField(), { target: { value: `${full}y` } });
  expect(nameField().value).toBe(full);
  // Pasting more than fits keeps the start, whole.
  fireEvent.change(nameField(), { target: { value: `${"x".repeat(40)}🚴🚴` } });
  expect(nameField().value).toBe("x".repeat(40));

  fireEvent.change(nameField(), { target: { value: full } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(savedName(store)).toBe(full);
});

test.each([
  ["🚴 Rider", "🚴"],
  ["émile", "É"],
  ["e\u0301mile", "E\u0301"],
])("the initial of %s is its first whole character", (name, initial) => {
  openProfile(205, name);

  const section = screen.getByRole("region", { name: "Name" });
  expect(within(section).getByText(name)).toBeTruthy();
  expect(within(section).getByText(initial, { exact: true })).toBeTruthy();
});

test("if the name cannot be saved, the sheet says so and the same sheet can try again", async () => {
  const { store } = openProfile(205);
  const write = store.write;
  let fail: ((problem: Error) => void) | null = null;
  store.write = () => new Promise<void>((_resolve, reject) => (fail = reject));
  fireEvent.click(screen.getByRole("button", { name: "Add name" }));
  fireEvent.change(nameField(), { target: { value: "Elisa" } });

  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
  const cancel = screen.getByRole<HTMLButtonElement>("button", { name: "Cancel" });
  fireEvent.click(save);

  // While the write is running the sheet is locked.
  await waitFor(() => expect(fail).not.toBeNull());
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.click(screen.getByRole("dialog"));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(nameField().readOnly).toBe(true);
  expect(save.disabled).toBe(true);
  expect(cancel.disabled).toBe(true);

  (fail as unknown as (problem: Error) => void)(new Error("disk full"));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "The name could not be saved. Try again.",
  );
  // Open again for the rider, with what was typed.
  expect(nameField().value).toBe("Elisa");
  expect(nameField().readOnly).toBe(false);
  expect(save.disabled).toBe(false);
  expect(cancel.disabled).toBe(false);
  expect(store.files.size).toBe(0);

  store.write = write;
  fireEvent.click(save);

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(savedName(store)).toBe("Elisa");
  expect(within(screen.getByRole("region", { name: "Name" })).getByText("Elisa")).toBeTruthy();
});

test("Profile has a While riding section; its row opens the Shown while riding sheet", async () => {
  const { store } = openProfile(205);

  expect(screen.getByRole("heading", { level: 2, name: "While riding" })).toBeTruthy();
  const row = screen.getByRole("button", { name: /Shown while riding/ });
  expect(row.textContent).toContain("Free ride 3 of 4 · planned ride 4 of 4");

  fireEvent.click(row);
  const sheet = screen.getByRole("dialog", { name: "Shown while riding" });
  const free = within(sheet).getByRole("region", { name: "Free ride" });
  expect(within(free).getByText("Power and In zone always shown")).toBeTruthy();
  expect(within(free).getByRole("switch", { name: "Energy" }).ariaChecked).toBe("false");

  fireEvent.click(within(free).getByRole("switch", { name: "Energy" }));

  // The row behind the sheet already says it, and the choice is on its way to the phone.
  expect(row.textContent).toContain("Free ride 4 of 4");
  await waitFor(() =>
    expect(JSON.parse(store.files.get("ride.json") ?? "{}").metrics).toEqual([
      "heartRate",
      "cadence",
      "elapsed",
      "energy",
    ]),
  );
  fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Profile's sheet has a Planned ride section with its own choice of four", async () => {
  const { store } = openProfile(205);
  const row = screen.getByRole("button", { name: /Shown while riding/ });
  fireEvent.click(row);
  const plan = within(screen.getByRole("dialog", { name: "Shown while riding" })).getByRole(
    "region",
    { name: "Planned ride" },
  );

  expect(within(plan).getByText("Power and Block ends in always shown")).toBeTruthy();
  expect(
    within(plan)
      .getAllByRole("switch")
      .map((item) => item.textContent),
  ).toEqual([
    "Heart rate",
    "Cadence",
    "Elapsed time",
    "Energy",
    "Time left in workout",
    "Time in current block",
  ]);
  expect(within(plan).getByRole("status").textContent).toContain("4 of 4 chosen");
  // Board 3's four are on, so the rest waits.
  expect(within(plan).getByRole<HTMLButtonElement>("switch", { name: "Energy" }).disabled).toBe(
    true,
  );

  fireEvent.click(within(plan).getByRole("switch", { name: "Cadence" }));
  fireEvent.click(within(plan).getByRole("switch", { name: "Time in current block" }));

  expect(row.textContent).toContain("Free ride 3 of 4 · planned ride 4 of 4");
  await waitFor(() =>
    expect(JSON.parse(store.files.get("ride.json") ?? "{}").planMetrics).toEqual([
      "heartRate",
      "elapsed",
      "workoutLeft",
      "timeInBlock",
    ]),
  );
  // The free ride's choice is not touched.
  expect(JSON.parse(store.files.get("ride.json") ?? "{}").metrics).toEqual([
    "heartRate",
    "cadence",
    "elapsed",
  ]);
});

test("Profile's two counters each say which kind of ride they count", () => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: /Shown while riding/ }));
  const sheet = screen.getByRole("dialog", { name: "Shown while riding" });

  expect(
    within(sheet)
      .getAllByRole("status")
      .map((status) => status.textContent),
  ).toEqual([
    "Free ride: 3 of 4 chosen",
    "Planned ride: 4 of 4 chosen · turn one off to choose another",
  ]);
});

test("a switch in each section, before the screen draws again, both count", async () => {
  const { store } = openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: /Shown while riding/ }));
  const sheet = screen.getByRole("dialog", { name: "Shown while riding" });
  const free = within(sheet).getByRole("region", { name: "Free ride" });
  const plan = within(sheet).getByRole("region", { name: "Planned ride" });

  act(() => {
    within(free).getByRole("switch", { name: "Energy" }).click();
    within(plan).getByRole("switch", { name: "Time left in workout" }).click();
  });

  await waitFor(() => {
    const file = JSON.parse(store.files.get("ride.json") ?? "{}");
    expect(file.metrics).toEqual(["heartRate", "cadence", "elapsed", "energy"]);
    expect(file.planMetrics).toEqual(["heartRate", "cadence", "elapsed"]);
  });
});

test("Block change alerts are on at first; the switch turns the sound and the edge off, and back on", async () => {
  const { store } = openProfile(205);
  const alerts = screen.getByRole("switch", { name: /Block change alerts/ });
  expect(alerts.textContent).toContain("Sound and screen edge 5 s before");
  expect(alerts.ariaChecked).toBe("true");

  fireEvent.click(alerts);
  expect(alerts.ariaChecked).toBe("false");
  await waitFor(() =>
    expect(JSON.parse(store.files.get("ride.json") ?? "{}").blockAlerts).toBe(false),
  );

  fireEvent.click(alerts);
  expect(alerts.ariaChecked).toBe("true");
  await waitFor(() =>
    expect(JSON.parse(store.files.get("ride.json") ?? "{}").blockAlerts).toBe(true),
  );
});

test("Edit FTP never selects over a keystroke or after leaving the field", async () => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
  const input = field();
  const select = vi.spyOn(input, "select");
  fireEvent.focus(input);
  fireEvent.input(input, { target: { value: "2" } });
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(select).not.toHaveBeenCalled();

  fireEvent.focus(input);
  fireEvent.blur(input);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(select).not.toHaveBeenCalled();
});
