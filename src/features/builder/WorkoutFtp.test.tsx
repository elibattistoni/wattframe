import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { App } from "../../App";
import type { Block } from "../../domain/workout";
import { saveDraft, type Draft } from "../../storage/draftFile";
import { memoryFileStore } from "../../storage/fileStore";
import { loadWorkouts, saveWorkout, type Workout } from "../../storage/workoutFiles";

const steady = (watts: number, seconds: number): Block => ({
  type: "steady",
  power: watts / 205,
  seconds,
});
const blocks = [steady(100, 600), steady(200, 720)];
/** Follows the Profile FTP. */
const follows: Workout = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Follows",
  created: "2026-11-18T18:00:00.000Z",
  blocks,
  tags: [],
};
/** Has a custom FTP of 220 W. */
const custom: Workout = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Custom",
  created: "2026-11-19T18:00:00.000Z",
  blocks,
  ftp: 220,
  tags: [],
};

async function openApp({
  draft = { blocks: [] },
  workouts = [],
}: { draft?: Draft; workouts?: Workout[] } = {}) {
  const store = memoryFileStore();
  for (const [index, workout] of workouts.entries()) {
    await saveWorkout(store, workout, workouts.slice(0, index));
  }
  await saveDraft(store, draft);
  render(
    <App
      store={store}
      initialProfile={{ ftp: 205, name: null }}
      initialDraft={draft}
      initialWorkouts={workouts}
    />,
  );
  return store;
}

function goTo(name: string) {
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const sheet = () => screen.getByRole("dialog");
const inSheet = (name: string | RegExp) =>
  within(sheet()).getByRole<HTMLButtonElement>("button", { name });
const radio = (name: RegExp) => within(sheet()).getByRole<HTMLInputElement>("radio", { name });
const customField = () =>
  within(sheet()).getByRole<HTMLInputElement>("textbox", { name: "Custom FTP in watts" });
const noSheet = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const blockNames = () =>
  screen.queryAllByRole("button", { name: /^Block \d+ of \d+:/ }).map((block) => block.ariaLabel);
const draftOf = (store: ReturnType<typeof memoryFileStore>) =>
  JSON.parse(store.files.get("draft.json") ?? "") as Draft;

function zoneLines(label: string) {
  return within(screen.getByRole("list", { name: label }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);
}

test("a custom FTP shows the zones old → new, and Apply gives the workout its watts", async () => {
  const store = await openApp({ draft: { blocks } });
  goTo("Builder");
  expect(blockNames()[1]).toMatch(/200 W/);

  fireEvent.click(button("Edit workout FTP"));
  expect(radio(/^Profile FTP/).checked).toBe(true);
  expect(within(sheet()).getByText("205 W")).toBeTruthy();
  fireEvent.click(radio(/^Custom, only for this workout/));
  expect(customField().value).toBe("205");
  fireEvent.change(customField(), { target: { value: "220" } });

  const lines = zoneLines("Zones in this workout at 220 W");
  expect(lines[0]).toMatch(/Recovery.*0–113.*0–121 W/);
  expect(lines[5]).toMatch(/Anaerobic.*247\+.*265\+ W/);
  fireEvent.click(inSheet("Apply 220 W"));
  await noSheet();

  // 200 W at 205 W is 97.56 % of the FTP: 215 W at 220 W.
  expect(blockNames()[1]).toMatch(/215 W/);
  expect(screen.getByRole("list", { name: "Power zones at 220 W FTP" })).toBeTruthy();
  expect(draftOf(store).ftp).toBe(220);
  // The Profile FTP stays as it is.
  expect(store.files.has("profile.json")).toBe(false);
});

test("going back to the Profile FTP takes the workout's own FTP away", async () => {
  const store = await openApp({ draft: { blocks, ftp: 220 } });
  goTo("Builder");
  expect(blockNames()[1]).toMatch(/215 W/);

  fireEvent.click(button("Edit workout FTP"));
  expect(radio(/^Custom/).checked).toBe(true);
  expect(customField().value).toBe("220");
  fireEvent.click(radio(/^Profile FTP/));
  expect(screen.queryByRole("textbox", { name: "Custom FTP in watts" })).toBeNull();
  expect(zoneLines("Zones in this workout at 205 W")[0]).toMatch(/0–121.*0–113 W/);
  fireEvent.click(inSheet("Apply 205 W"));
  await noSheet();

  expect(blockNames()[1]).toMatch(/200 W/);
  expect(draftOf(store).ftp).toBeUndefined();
});

test("a custom FTP out of the limits says so and cannot be applied", async () => {
  await openApp({ draft: { blocks } });
  goTo("Builder");
  fireEvent.click(button("Edit workout FTP"));
  fireEvent.click(radio(/^Custom/));
  fireEvent.change(customField(), { target: { value: "40" } });

  expect(within(sheet()).getByText("Enter a number from 50 to 600.")).toBeTruthy();
  expect(customField().getAttribute("aria-invalid")).toBe("true");
  expect(inSheet("Apply").disabled).toBe(true);

  fireEvent.click(inSheet("Increase custom FTP by 1 watt"));
  expect(customField().value).toBe("50");
  expect(inSheet("Apply 50 W").disabled).toBe(false);
});

test("Cancel changes nothing", async () => {
  const store = await openApp({ draft: { blocks } });
  goTo("Builder");
  fireEvent.click(button("Edit workout FTP"));
  fireEvent.click(radio(/^Custom/));
  fireEvent.change(customField(), { target: { value: "220" } });
  fireEvent.click(inSheet("Cancel"));
  await noSheet();

  expect(blockNames()[1]).toMatch(/200 W/);
  expect(draftOf(store).ftp).toBeUndefined();
});

test("if the FTP cannot be written, the sheet stays and says so", async () => {
  const store = await openApp({ draft: { blocks } });
  goTo("Builder");
  fireEvent.click(button("Edit workout FTP"));
  fireEvent.click(radio(/^Custom/));
  fireEvent.change(customField(), { target: { value: "220" } });
  const write = store.write;
  store.write = () => Promise.reject(new Error("disk full"));
  fireEvent.click(inSheet("Apply 220 W"));

  expect((await within(sheet()).findByRole("alert")).textContent).toBe(
    "The FTP could not be applied. Try again.",
  );
  expect(blockNames()[1]).toMatch(/200 W/);

  store.write = write;
  fireEvent.click(inSheet("Apply 220 W"));
  await noSheet();
  expect(blockNames()[1]).toMatch(/215 W/);
});

test("saving the workout saves its FTP with it, and the list and its view show it", async () => {
  const store = await openApp({ draft: { blocks, ftp: 220 } });
  goTo("Builder");
  fireEvent.click(button("Save workout"));
  expect(within(sheet()).getByText("220 W")).toBeTruthy();
  fireEvent.click(inSheet(/^Save/));
  await noSheet();

  const [saved] = await loadWorkouts(store);
  expect(saved?.ftp).toBe(220);
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${saved?.name}`) }));
  expect(screen.getByText(/FTP 220 W/)).toBeTruthy();
  expect(screen.getByText("12:00 · 215 W")).toBeTruthy();
});

test("after a Profile FTP change only the workouts that follow it get new watts", async () => {
  await openApp({ workouts: [follows, custom] });
  goTo("Profile");
  fireEvent.click(button("Edit FTP"));
  fireEvent.change(within(sheet()).getByRole("textbox", { name: "FTP in watts" }), {
    target: { value: "210" },
  });
  fireEvent.click(inSheet("Save 210 W"));
  await noSheet();
  goTo("Workouts");

  fireEvent.click(button(/^Follows/));
  expect(screen.getByText(/FTP 210 W/)).toBeTruthy();
  // 200 W at 205 W is 204.88 W at 210 W.
  expect(screen.getByText("12:00 · 205 W")).toBeTruthy();
  fireEvent.click(button("Workouts"));

  fireEvent.click(await screen.findByRole("button", { name: /^Custom/ }));
  expect(screen.getByText(/FTP 220 W/)).toBeTruthy();
  expect(screen.getByText("12:00 · 215 W")).toBeTruthy();
});

test("Edit brings the workout's FTP into the Builder, and an edit of only the FTP asks before it is lost", async () => {
  const store = await openApp({ workouts: [custom] });
  fireEvent.click(button(/^Custom/));
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Edit/));
  await screen.findByText("Editing");

  expect(draftOf(store).ftp).toBe(220);
  expect(blockNames()[1]).toMatch(/215 W/);
  fireEvent.click(button("Edit workout FTP"));
  fireEvent.click(radio(/^Profile FTP/));
  fireEvent.click(inSheet("Apply 205 W"));
  await noSheet();

  fireEvent.click(button("Cancel edit"));
  expect(within(sheet()).getByRole("heading", { name: "Discard changes?" })).toBeTruthy();
  fireEvent.click(inSheet("Keep editing"));
  await noSheet();

  fireEvent.click(button("Save workout"));
  fireEvent.click(inSheet(/^Update/));
  await screen.findByText(/FTP 205 W/);
  const [updated] = await loadWorkouts(store);
  expect(updated?.ftp).toBeUndefined();
});

test("Duplicate keeps the custom FTP", async () => {
  const store = await openApp({ workouts: [custom] });
  fireEvent.click(button(/^Custom/));
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Duplicate/));
  await waitFor(() => expect(draftOf(store).ftp).toBe(220));

  expect(screen.queryByText("Editing")).toBeNull();
  expect(blockNames()[1]).toMatch(/215 W/);
});

test("blocks in the Builder at another FTP than a saved workout's are not that workout", async () => {
  // The same blocks, but following the Profile: replacing them would lose that choice.
  await openApp({ draft: { blocks }, workouts: [custom] });
  fireEvent.click(button(/^Custom/));
  fireEvent.click(button("More actions for this workout"));
  fireEvent.click(inSheet(/^Duplicate/));

  expect(
    await within(sheet()).findByRole("heading", { name: "Replace your blocks?" }),
  ).toBeTruthy();
});

test("Clear takes the workout's own FTP away with its blocks, on the phone too", async () => {
  const store = await openApp({ draft: { blocks, ftp: 220 } });
  goTo("Builder");
  fireEvent.click(button("Clear"));
  fireEvent.click(inSheet("Clear"));
  await noSheet();

  expect(draftOf(store)).toEqual({ version: 1, blocks: [] });
  expect(screen.getByRole("list", { name: "Power zones at 205 W FTP" })).toBeTruthy();
  expect(document.activeElement?.getAttribute("data-focus")).toBe("slot");
});

test("switching to Profile FTP before the frame skips the detached custom field", async () => {
  await openApp({ draft: { blocks, ftp: 220 } });
  goTo("Builder");
  fireEvent.click(button("Edit workout FTP"));
  const input = customField();
  const select = vi.spyOn(input, "select");
  fireEvent.focus(input);
  fireEvent.click(radio(/^Profile FTP/));
  expect(input.isConnected).toBe(false);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(select).not.toHaveBeenCalled();
});
