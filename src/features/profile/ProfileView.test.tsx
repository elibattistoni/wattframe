import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { App } from "../../App";
import { listenToSystemBack } from "../../platform/systemBack";
import { memoryFileStore } from "../../storage/fileStore";

function openProfile(ftp: number | null) {
  const store = memoryFileStore();
  const view = render(<App store={store} initialProfile={{ ftp }} />);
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

afterEach(() => {
  // A test that leaves a sheet open must not leave the page switched off for the next one.
  for (const element of document.body.children) (element as HTMLElement).inert = false;
});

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
    () => fireEvent.click(document.querySelector('[class*="scrim"]') as Element),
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

test("dragging the sheet down far enough closes it; a short drag does not", () => {
  openProfile(205);
  fireEvent.click(screen.getByRole("button", { name: "Edit FTP" }));
  const grip = screen.getByRole("heading", { name: "Edit FTP" }).parentElement as HTMLElement;

  fireEvent.pointerDown(grip, { clientY: 300 });
  fireEvent.pointerMove(grip, { clientY: 340 });
  fireEvent.pointerUp(grip);
  expect(screen.getByRole("dialog")).toBeTruthy();

  fireEvent.pointerDown(grip, { clientY: 300 });
  fireEvent.pointerMove(grip, { clientY: 400 });
  fireEvent.pointerUp(grip);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("while the sheet is open the view behind is switched off, and the focus comes back after", () => {
  const { container } = openProfile(205);
  const edit = screen.getByRole("button", { name: "Edit FTP" });
  edit.focus();
  fireEvent.click(edit);

  const sheet = screen.getByRole("dialog");
  expect(document.activeElement).toBe(sheet);
  expect(container.inert).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(container.inert).toBe(false);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit FTP" }));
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
