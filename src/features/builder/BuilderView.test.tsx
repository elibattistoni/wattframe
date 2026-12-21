import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../../App";
import { Startup } from "../../app/Startup";
import type { Block } from "../../domain/workout";
import { loadDraft } from "../../storage/draftFile";
import { memoryFileStore } from "../../storage/fileStore";

const steady = (watts: number, seconds: number, ftp = 205): Block => ({
  type: "steady",
  power: watts / ftp,
  seconds,
});

function openBuilder(blocks: Block[] = [], ftp: number | null = 205) {
  const store = memoryFileStore();
  const view = render(
    <App store={store} initialProfile={{ ftp, name: null }} initialDraft={{ blocks }} />,
  );
  goTo("Builder");
  return { store, ...view };
}

function goTo(name: string) {
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}

const savedBlocks = (store: ReturnType<typeof memoryFileStore>) => {
  const text = store.files.get("draft.json");
  return text === undefined ? undefined : (JSON.parse(text) as { blocks: Block[] }).blocks;
};
const blockNames = () =>
  screen.queryAllByRole("button", { name: /^Block \d+ of \d+:/ }).map((block) => block.ariaLabel);
const power = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Power in watts" });
const duration = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Duration" });
const powerLine = () => screen.getByText(/% FTP/).textContent;
const zoneRadio = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
/** A button of the open sheet: in a browser nothing behind a sheet can be reached. */
const inSheet = (name: string | RegExp) =>
  within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", { name });
const noSheet = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

/**
 * Makes every write wait. Once a write is waiting, `finish` lets them through, in order,
 * and `fail` makes them fail. Both give the store its own write back.
 */
function holdWrites(store: ReturnType<typeof memoryFileStore>) {
  const write = store.write;
  let waiting = 0;
  let release = () => {};
  let refuse = () => {};
  const held = new Promise<void>((resolve, reject) => {
    release = resolve;
    refuse = () => reject(new Error("disk full"));
  });
  store.write = (...file) => {
    waiting += 1;
    return held.then(() => write(...file));
  };
  const end = (how: () => void) => async () => {
    await waitFor(() => expect(waiting).toBeGreaterThan(0));
    store.write = write;
    how();
  };
  return { finish: end(release), fail: end(refuse) };
}

const held = (control: HTMLElement) => control.getAttribute("aria-disabled") === "true";

/** Types in a field and leaves it, as a rider does. */
function type(field: HTMLInputElement, text: string) {
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: text } });
  fireEvent.blur(field);
}

/** Adds a block in a zone through the two sheets, with the values the sheet starts from. */
async function addBlock(tile: RegExp, slot = "Add block after the last one") {
  fireEvent.click(button(slot));
  fireEvent.click(inSheet(tile));
  fireEvent.click(inSheet("Add block"));
  await noSheet();
}

test("an empty Builder shows the FTP, the zones and a graph with one slot", () => {
  openBuilder();

  expect(screen.getByRole("heading", { level: 1, name: "New workout" })).toBeTruthy();
  expect(screen.getByText("Workout FTP")).toBeTruthy();
  expect(screen.getByText("205 W")).toBeTruthy();
  const zones = screen.getByRole("list", { name: "Power zones at 205 W FTP" });
  expect(
    within(zones)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Z10–113", "Z2114–154", "Z3155–185", "Z4186–215", "Z5216–246", "Z6247+"]);
  const graph = screen.getByRole("region", { name: "Workout graph" });
  expect(within(graph).getByRole("group", { name: "Empty workout graph" })).toBeTruthy();
  expect(
    within(graph)
      .getAllByRole("button")
      .map((item) => item.textContent),
  ).toEqual(["Add first block"]);
  // The 30-minute window, its unit once under the watt labels, and no overview strip.
  expect(graph.textContent).toContain("min051015202530");
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  expect(screen.queryByText(/^Total/)).toBeNull();
  expect(screen.queryByText("Tap a block for options")).toBeNull();
});

test("the first block is added through the block types and the block's details", async () => {
  const { store } = openBuilder();

  fireEvent.click(button("Add first block"));
  const types = screen.getByRole("dialog", { name: "Add block" });
  expect(within(types).getByRole("heading", { level: 3, name: "Steady in a zone" })).toBeTruthy();
  expect(
    within(types)
      .getAllByRole("button")
      .map((item) => item.textContent),
  ).toEqual([
    "",
    "Warm-up Power ramps up",
    "Z1Recovery 0–113 W",
    "Z2Endurance 114–154 W",
    "Z3Tempo 155–185 W",
    "Z4Threshold 186–215 W",
    "Z5VO2max 216–246 W",
    "Z6Anaerobic 247+ W",
    "Intervals Repeat work + recovery",
    "Cool-down Power ramps down",
  ]);

  fireEvent.click(button(/Endurance/));
  const details = screen.getByRole("dialog", { name: "Zone block" });
  expect(within(details).getByText("New block · first block")).toBeTruthy();
  expect(within(details).getByText("Follows the power · tap to jump")).toBeTruthy();
  expect(zoneRadio("Z2 Endurance").checked).toBe(true);
  expect(power().value).toBe("135 W");
  expect(powerLine()).toBe("66% FTP · Z2 Endurance");
  expect(duration().value).toBe("10:00");
  expect(within(details).getByText("steps of 30 s")).toBeTruthy();

  fireEvent.click(button("Add block"));
  await noSheet();

  expect(screen.getByText("Total 10:00")).toBeTruthy();
  expect(screen.getByText(/· 1 block$/)).toBeTruthy();
  // The hint "Tap a block for options" is gone with the redesign (WF-61).
  expect(screen.queryByText("Tap a block for options")).toBeNull();
  expect(blockNames()).toEqual(["Block 1 of 1: Z2 Endurance, 135 W, 10:00"]);
  expect(
    screen.getByRole("group", {
      // It fits the window: nothing to scroll, so nothing said about it.
      name: "Workout graph: 1 block, 10:00 in total.",
    }),
  ).toBeTruthy();
  expect(savedBlocks(store)).toEqual([steady(135, 600)]);
  // The slot that was tapped is gone; the small one after the block has the focus.
  expect(document.activeElement).toBe(button("Add block after the last one"));
  expect(button("Clear")).toBeTruthy();
});

test("the zone follows the power, and says so when the power moves it", async () => {
  openBuilder();
  fireEvent.click(button("Add first block"));
  fireEvent.click(button(/Endurance/));

  type(power(), "150");
  expect(powerLine()).toBe("73% FTP · Z2 Endurance");

  fireEvent.click(button("Increase power by 5 watts"));
  expect(power().value).toBe("155 W");
  expect(powerLine()).toBe("76% FTP · now Z3 Tempo");
  expect(zoneRadio("Z3 Tempo").checked).toBe(true);
  expect(zoneRadio("Z2 Endurance").checked).toBe(false);

  // Inside the zone there is nothing new to say.
  fireEvent.click(button("Increase power by 5 watts"));
  expect(powerLine()).toBe("78% FTP · Z3 Tempo");

  type(power(), "154");
  expect(powerLine()).toBe("75% FTP · now Z2 Endurance");
  type(power(), "155");
  expect(powerLine()).toBe("76% FTP · now Z3 Tempo");
});

test("a tap on a zone jumps into it", () => {
  openBuilder();
  fireEvent.click(button("Add first block"));
  fireEvent.click(button(/Endurance/));

  fireEvent.click(zoneRadio("Z5 VO2max"));
  expect(power().value).toBe("230 W");
  expect(powerLine()).toBe("112% FTP · Z5 VO2max");
  expect(zoneRadio("Z5 VO2max").checked).toBe(true);

  fireEvent.click(zoneRadio("Z1 Recovery"));
  expect(power().value).toBe("105 W");
  expect(zoneRadio("Z6 Anaerobic").getAttribute("aria-label")).toBe("Z6 Anaerobic");
});

test("the power stays between 0 W and 150% of the FTP, typed or stepped", () => {
  openBuilder();
  fireEvent.click(button("Add first block"));
  fireEvent.click(button(/Recovery/));

  type(power(), "999");
  expect(power().value).toBe("307 W");
  expect(button("Increase power by 5 watts").disabled).toBe(true);
  fireEvent.click(button("Decrease power by 5 watts"));
  expect(power().value).toBe("302 W");
  fireEvent.click(button("Increase power by 5 watts"));
  expect(power().value).toBe("307 W");

  type(power(), "3");
  fireEvent.click(button("Decrease power by 5 watts"));
  expect(power().value).toBe("0 W");
  expect(powerLine()).toBe("0% FTP · Z1 Recovery");
  expect(button("Decrease power by 5 watts").disabled).toBe(true);

  // What is not a number of watts puts the old value back.
  type(power(), "fast");
  expect(power().value).toBe("0 W");
  type(power(), "120 w");
  expect(power().value).toBe("120 W");
});

test("the duration is stepped by 30 s or typed, and stays between 30 s and 3 hours", () => {
  openBuilder();
  fireEvent.click(button("Add first block"));
  fireEvent.click(button(/Recovery/));

  fireEvent.click(button("Increase duration by 30 seconds"));
  expect(duration().value).toBe("10:30");
  fireEvent.click(button("Decrease duration by 30 seconds"));
  fireEvent.click(button("Decrease duration by 30 seconds"));
  expect(duration().value).toBe("9:30");

  type(duration(), "45");
  expect(duration().value).toBe("45:00");
  type(duration(), "7.30");
  expect(duration().value).toBe("7:30");
  // Off the steps: the nearest one.
  type(duration(), "7:40");
  expect(duration().value).toBe("7:30");
  type(duration(), "1:05:00");
  expect(duration().value).toBe("1:05:00");
  type(duration(), "500");
  expect(duration().value).toBe("3:00:00");
  expect(button("Increase duration by 30 seconds").disabled).toBe(true);
  type(duration(), "0");
  expect(duration().value).toBe("0:30");
  expect(button("Decrease duration by 30 seconds").disabled).toBe(true);
  type(duration(), "soon");
  expect(duration().value).toBe("0:30");
});

test("the keyboard's done key takes the typed value and does not add the block", () => {
  const { store } = openBuilder();
  fireEvent.click(button("Add first block"));
  fireEvent.click(button(/Recovery/));

  fireEvent.focus(power());
  expect(power().value).toBe("105");
  fireEvent.change(power(), { target: { value: "90" } });
  const sent = fireEvent.keyDown(power(), { key: "Enter" });

  // The key was taken: the browser does not send the form.
  expect(sent).toBe(false);
  expect(power().value).toBe("90 W");
  expect(screen.getByRole("dialog", { name: "Zone block" })).toBeTruthy();
  expect(store.files.size).toBe(0);
});

test("Cancel and Close leave the workout as it was", () => {
  const { store } = openBuilder([steady(135, 600)]);

  fireEvent.click(button("Add block after the last one"));
  fireEvent.click(button("Close"));
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(button("Add block after the last one"));
  fireEvent.click(button(/Tempo/));
  expect(screen.getByText("New block · after block 1")).toBeTruthy();
  fireEvent.click(button("Cancel"));

  expect(screen.queryByRole("dialog")).toBeNull();
  expect(blockNames()).toHaveLength(1);
  expect(store.files.size).toBe(0);
});

test("a tap on a block offers to edit it, and the edit is saved", async () => {
  const { store } = openBuilder([steady(135, 600), steady(170, 300)]);

  fireEvent.click(button(/^Block 2 of 2/));
  const actions = screen.getByRole("dialog", { name: "Block 2 of 2" });
  expect(within(actions).getByText("Zone block")).toBeTruthy();
  expect(within(actions).getByText(/^Z3 Tempo/).parentElement?.textContent).toBe(
    "Z3 Tempo 170 W 5:00",
  );
  expect(within(actions).getByText("83% FTP · starts at 10:00")).toBeTruthy();
  expect(
    within(actions)
      .getAllByRole("button")
      .map((item) => item.textContent),
  ).toEqual([
    "",
    "Move earlier",
    "Move later",
    "Edit block Zone, power and duration",
    "Add block before Opens the block types",
    "Add block after Opens the block types",
    "Delete block You can undo right after",
  ]);

  fireEvent.click(button(/^Edit block/));
  const details = screen.getByRole("dialog", { name: "Edit block" });
  expect(within(details).getByText("Block 2 of 2 · zone block")).toBeTruthy();
  expect(power().value).toBe("170 W");
  expect(duration().value).toBe("5:00");
  expect(zoneRadio("Z3 Tempo").checked).toBe(true);

  type(power(), "200");
  type(duration(), "8");
  fireEvent.click(button("Save changes"));
  await noSheet();

  expect(blockNames()).toEqual([
    "Block 1 of 2: Z2 Endurance, 135 W, 10:00",
    "Block 2 of 2: Z4 Threshold, 200 W, 8:00",
  ]);
  expect(screen.getByText("Total 18:00")).toBeTruthy();
  expect(screen.getByText(/· 2 blocks$/)).toBeTruthy();
  expect(savedBlocks(store)).toEqual([steady(135, 600), steady(200, 480)]);
});

test("a block can be added before or after another one", async () => {
  const { store } = openBuilder([steady(135, 600), steady(170, 300)]);

  fireEvent.click(button(/^Block 1 of 2/));
  fireEvent.click(inSheet(/^Add block before/));
  expect(screen.getByRole("dialog", { name: "Add block" })).toBeTruthy();
  fireEvent.click(button(/Recovery/));
  expect(screen.getByText("New block · before block 1")).toBeTruthy();
  fireEvent.click(button("Add block"));
  await noSheet();

  fireEvent.click(button(/^Block 2 of 3/));
  fireEvent.click(inSheet(/^Add block after/));
  fireEvent.click(inSheet(/Anaerobic/));
  expect(screen.getByText("New block · after block 2")).toBeTruthy();
  fireEvent.click(button("Add block"));
  await noSheet();

  expect(blockNames()).toEqual([
    "Block 1 of 4: Z1 Recovery, 105 W, 10:00",
    "Block 2 of 4: Z2 Endurance, 135 W, 10:00",
    "Block 3 of 4: Z6 Anaerobic, 265 W, 10:00",
    "Block 4 of 4: Z3 Tempo, 170 W, 5:00",
  ]);
  expect(savedBlocks(store)).toHaveLength(4);
});

test("a deleted block can be put back right after", async () => {
  const { store } = openBuilder([steady(135, 600), steady(170, 300), steady(105, 300)]);

  fireEvent.click(button(/^Block 2 of 3/));
  fireEvent.click(button(/^Delete block/));
  await noSheet();

  expect(screen.getByRole("status").textContent).toBe("Block deletedUndo");
  expect(blockNames()).toEqual([
    "Block 1 of 2: Z2 Endurance, 135 W, 10:00",
    "Block 2 of 2: Z1 Recovery, 105 W, 5:00",
  ]);
  expect(screen.getByText("Total 15:00")).toBeTruthy();
  expect(savedBlocks(store)).toEqual([steady(135, 600), steady(105, 300)]);
  expect(document.activeElement).toBe(button("Undo"));

  fireEvent.click(button("Undo"));

  await waitFor(() => expect(blockNames()).toHaveLength(3));
  expect(blockNames()[1]).toBe("Block 2 of 3: Z3 Tempo, 170 W, 5:00");
  expect(screen.getByRole("status").textContent).toBe("");
  expect(savedBlocks(store)).toEqual([steady(135, 600), steady(170, 300), steady(105, 300)]);
  expect(document.activeElement).toBe(button(/^Block 2 of 3/));
});

test("the offer to undo ends with the next change, and when the Builder is left", async () => {
  openBuilder([steady(135, 600), steady(170, 300), steady(105, 300)]);

  fireEvent.click(button(/^Block 1 of 3/));
  fireEvent.click(button(/^Delete block/));
  await noSheet();
  expect(button("Undo")).toBeTruthy();

  await addBlock(/Tempo/);
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(blockNames()).toHaveLength(3);

  fireEvent.click(button(/^Block 1 of 3/));
  fireEvent.click(button(/^Delete block/));
  await noSheet();
  goTo("Profile");
  goTo("Builder");
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(blockNames()).toHaveLength(2);
});

test("Clear asks first, and then empties the Builder", async () => {
  const { store } = openBuilder([steady(135, 600), steady(170, 300)]);

  fireEvent.click(button("Clear"));
  const sheet = screen.getByRole("dialog", { name: "Clear this workout?" });
  expect(
    within(sheet).getByText(
      "All 2 blocks are removed and the Builder starts empty. This can’t be undone.",
    ),
  ).toBeTruthy();
  fireEvent.click(button("Keep editing"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(blockNames()).toHaveLength(2);
  expect(store.files.size).toBe(0);

  fireEvent.click(button("Clear"));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear" }));
  await noSheet();

  expect(blockNames()).toEqual([]);
  expect(savedBlocks(store)).toEqual([]);
  expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  expect(screen.queryByText(/^Total/)).toBeNull();
  expect(document.activeElement).toBe(button("Add first block"));
});

test("with one block, Clear speaks of one block", () => {
  openBuilder([steady(135, 600)]);

  fireEvent.click(button("Clear"));

  expect(
    screen.getByText("Its block is removed and the Builder starts empty. This can’t be undone."),
  ).toBeTruthy();
});

test("the workout is still there after a change of view and after a restart", async () => {
  const { store, unmount } = openBuilder();
  await addBlock(/Endurance/, "Add first block");
  await addBlock(/Threshold/);

  goTo("Profile");
  goTo("Builder");
  expect(blockNames()).toEqual([
    "Block 1 of 2: Z2 Endurance, 135 W, 10:00",
    "Block 2 of 2: Z4 Threshold, 200 W, 10:00",
  ]);

  unmount();
  render(
    <App
      store={store}
      initialProfile={{ ftp: 205, name: null }}
      initialDraft={await loadDraft(store)}
    />,
  );
  goTo("Builder");
  expect(blockNames()).toEqual([
    "Block 1 of 2: Z2 Endurance, 135 W, 10:00",
    "Block 2 of 2: Z4 Threshold, 200 W, 10:00",
  ]);
  expect(screen.getByText("Total 20:00")).toBeTruthy();
});

test("the blocks keep their share of the FTP: another FTP gives other watts", () => {
  openBuilder([steady(135, 600)], 250);

  expect(blockNames()).toEqual(["Block 1 of 1: Z2 Endurance, 165 W, 10:00"]);
  fireEvent.click(button(/^Block 1 of 1/));
  fireEvent.click(button(/^Edit block/));
  expect(power().value).toBe("165 W");
  expect(powerLine()).toBe("66% FTP · Z2 Endurance");
});

test("a workout longer than an hour keeps the 30-minute window and scrolls, with an overview", () => {
  openBuilder([steady(135, 3600), steady(105, 60)]);

  const graph = screen.getByRole("region", { name: "Workout graph" });
  // Marks every 5 minutes, past the end of the workout to where the + slot ends, then "FTP".
  expect(graph.textContent).toContain("min05101520253035404550556065FTP");
  expect(graph.textContent).not.toContain("90");
  expect(screen.getByText("Total 1:01:00")).toBeTruthy();

  const overview = screen.getByRole("slider", { name: "Part of the workout on screen" });
  expect(overview.getAttribute("aria-valuetext")).toBe("0:00 to 30:00 of 1:01:00");
  // Moving the slider scrolls the graph; the graph's scroll moves the slider.
  const window = screen.getByRole("group", { name: /^Workout graph: 2 blocks, 1:01:00/ });
  fireEvent.change(overview, { target: { value: "190" } });
  expect(window.scrollLeft).toBe(190);
  fireEvent.scroll(window);
  // 190 px of a 337 px window that holds 30 minutes: 16:55 in.
  expect(overview.getAttribute("aria-valuetext")).toBe("16:55 to 46:55 of 1:01:00");
});

test("a workout that fits the window has no overview and no Blocks button", () => {
  openBuilder([steady(135, 600), steady(105, 600)]);
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.queryByRole("button", { name: "Blocks" })).toBeNull();
});

test("without an FTP, the first block starts with setting the FTP", async () => {
  const { store } = openBuilder([], null);

  expect(screen.getByText("Not set")).toBeTruthy();
  expect(screen.queryByRole("list")).toBeNull();

  // "Not now" leaves the Builder as it was.
  fireEvent.click(button("Add first block"));
  expect(screen.getByRole("dialog", { name: "Set your FTP" })).toBeTruthy();
  fireEvent.click(button("Not now"));
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(button("Add first block"));
  fireEvent.change(screen.getByRole("textbox", { name: "FTP in watts" }), {
    target: { value: "200" },
  });
  fireEvent.click(button("Save 200 W"));

  // With the FTP saved, the block types open by themselves.
  const types = await screen.findByRole("dialog", { name: "Add block" });
  expect(within(types).getByRole("button", { name: /Endurance/ }).textContent).toBe(
    "Z2Endurance 111–150 W",
  );
  expect(screen.getByText("200 W")).toBeTruthy();
  expect(JSON.parse(store.files.get("profile.json") ?? "")).toMatchObject({ ftp: 200 });
});

test("blocks without an FTP are shown by their share of it, and a tap asks for the FTP", () => {
  // The profile was lost or set aside, the draft was not.
  openBuilder([steady(135, 600)], null);

  expect(blockNames()).toEqual(["Block 1 of 1: Z2 Endurance, 66% FTP, 10:00"]);
  fireEvent.click(button(/^Block 1 of 1/));
  expect(screen.getByRole("dialog", { name: "Set your FTP" })).toBeTruthy();
});

test("the workout saved on the phone is read before the app is shown", async () => {
  const store = memoryFileStore({
    "profile.json": '{"version":1,"ftp":205,"name":null}',
    "draft.json": JSON.stringify({ version: 1, blocks: [steady(170, 300)] }),
  });
  render(<Startup store={store} />);

  await screen.findByRole("navigation", { name: "Main" });
  goTo("Builder");
  expect(blockNames()).toEqual(["Block 1 of 1: Z3 Tempo, 170 W, 5:00"]);
});

test("an edit of the duration leaves the power as it is stored, at any FTP", async () => {
  // Built as 300 W at 200 W and 155 W at 250 W: 1.5 and 0.62 of the FTP, which are
  // 307.5 W and 127.1 W now. Neither is the share that 308 W or 127 W would give.
  const built = [steady(300, 600, 200), steady(155, 600, 250)];
  const { store } = openBuilder(built, 205);
  expect(blockNames()[0]).toBe("Block 1 of 2: Z6 Anaerobic, 308 W, 10:00");

  for (const [name, minutes] of [
    [/^Block 1 of 2/, "12"],
    [/^Block 2 of 2/, "8"],
  ] as const) {
    fireEvent.click(button(name));
    fireEvent.click(inSheet(/^Edit block/));
    // A visit to the power field changes nothing, also above the highest watts to type.
    fireEvent.focus(power());
    fireEvent.blur(power());
    type(duration(), minutes);
    fireEvent.click(inSheet("Save changes"));
    await noSheet();
  }

  expect(savedBlocks(store)).toEqual([
    { type: "steady", power: 1.5, seconds: 720 },
    { type: "steady", power: 155 / 250, seconds: 480 },
  ]);
  // The file is one the app reads back: the workout is there after a restart.
  expect((await loadDraft(store)).blocks).toHaveLength(2);
  expect(blockNames()[0]).toBe("Block 1 of 2: Z6 Anaerobic, 308 W, 12:00");
});

test("a power changed at the limit is saved inside it", async () => {
  const { store } = openBuilder([steady(300, 600, 200)], 205);

  fireEvent.click(button(/^Block 1 of 1/));
  fireEvent.click(inSheet(/^Edit block/));
  expect(power().value).toBe("308 W");
  expect(inSheet("Increase power by 5 watts").disabled).toBe(true);
  type(power(), "400");
  expect(power().value).toBe("307 W");
  fireEvent.click(inSheet("Save changes"));
  await noSheet();

  expect(savedBlocks(store)).toEqual([{ type: "steady", power: 307 / 205, seconds: 600 }]);
  expect((await loadDraft(store)).blocks).toHaveLength(1);
});

test("while a deleted block is being put back, no sheet opens on the workout", async () => {
  const { store } = openBuilder([steady(100, 600), steady(170, 300)]);
  fireEvent.click(button(/^Block 1 of 2/));
  fireEvent.click(inSheet(/^Delete block/));
  await noSheet();

  const { finish } = holdWrites(store);
  fireEvent.click(button("Undo"));
  expect(button("Undo").disabled).toBe(true);
  // What cannot be used for this moment says so to a screen reader, and keeps the focus.
  expect(
    [button(/^Block 1 of 1/), button("Add block after the last one"), button("Clear")].map(held),
  ).toEqual([true, true, true]);

  // The block that is "1 of 1" now is "2 of 2" in a moment: nothing may start from it.
  fireEvent.click(button(/^Block 1 of 1/));
  fireEvent.click(button("Add block after the last one"));
  fireEvent.click(button("Clear"));
  fireEvent.click(button("Undo"));
  expect(screen.queryByRole("dialog")).toBeNull();

  await finish();
  await waitFor(() => expect(blockNames()).toHaveLength(2));
  expect(savedBlocks(store)).toEqual([steady(100, 600), steady(170, 300)]);
  expect(
    [button(/^Block 1 of 2/), button("Add block after the last one"), button("Clear")].map(held),
  ).toEqual([false, false, false]);

  // With the workout at rest the same tap opens the block it names.
  fireEvent.click(button(/^Block 2 of 2: Z3 Tempo, 170 W/));
  fireEvent.click(inSheet(/^Edit block/));
  type(duration(), "6");
  fireEvent.click(inSheet("Save changes"));
  await noSheet();
  expect(savedBlocks(store)).toEqual([steady(100, 600), steady(170, 360)]);
});

test("a write that is still running when the Builder is left holds it on return too", async () => {
  const { store } = openBuilder([steady(100, 600), steady(170, 300)]);
  fireEvent.click(button(/^Block 1 of 2/));
  fireEvent.click(inSheet(/^Delete block/));
  await noSheet();

  const { finish } = holdWrites(store);
  fireEvent.click(button("Undo"));
  goTo("Profile");
  goTo("Builder");

  expect(blockNames()).toHaveLength(1);
  // The undo that is running is still on the screen (a frame later, so that it is
  // announced), and still held.
  expect((await screen.findByRole<HTMLButtonElement>("button", { name: "Undo" })).disabled).toBe(
    true,
  );
  fireEvent.click(button(/^Block 1 of 1/));
  fireEvent.click(button("Clear"));
  expect(screen.queryByRole("dialog")).toBeNull();

  await finish();
  await waitFor(() => expect(blockNames()).toHaveLength(2));
  expect(screen.getByRole("status").textContent).toBe("");
  fireEvent.click(button(/^Block 1 of 2: Z1 Recovery, 100 W/));
  expect(screen.getByRole("dialog", { name: "Block 1 of 2" })).toBeTruthy();
});

test("an undo that fails while the rider is elsewhere says so on return, and can be tried again", async () => {
  const { store } = openBuilder([steady(100, 600), steady(170, 300)]);
  fireEvent.click(button(/^Block 1 of 2/));
  fireEvent.click(inSheet(/^Delete block/));
  await noSheet();

  const { fail } = holdWrites(store);
  fireEvent.click(button("Undo"));
  goTo("Profile");
  // The failure arrives while another view is shown.
  await fail();
  await new Promise((resolve) => setTimeout(resolve));
  expect(savedBlocks(store)).toEqual([steady(170, 300)]);
  goTo("Builder");

  expect(await screen.findByText("The block could not be put back")).toBeTruthy();
  expect(blockNames()).toEqual(["Block 1 of 1: Z3 Tempo, 170 W, 5:00"]);

  // Still there after leaving again: the rider asked for the block and does not have it.
  goTo("Profile");
  goTo("Builder");
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await waitFor(() => expect(blockNames()).toHaveLength(2));
  expect(savedBlocks(store)).toEqual([steady(100, 600), steady(170, 300)]);
  expect(screen.getByRole("status").textContent).toBe("");
});

test("without an FTP, Set FTP sets it and stays on the Builder", async () => {
  openBuilder([], null);

  fireEvent.click(button("Set FTP"));
  fireEvent.change(screen.getByRole("textbox", { name: "FTP in watts" }), {
    target: { value: "200" },
  });
  fireEvent.click(button("Save 200 W"));

  await noSheet();
  expect(screen.getByText("200 W")).toBeTruthy();
  expect(screen.getByRole("list", { name: "Power zones at 200 W FTP" })).toBeTruthy();
  // "Set FTP" is gone: the focus is on the slot, not lost.
  expect(document.activeElement).toBe(button("Add first block"));
});

test("while a block is being saved the sheet is locked, and it closes when the save is done", async () => {
  const { store } = openBuilder();
  const write = store.write;
  let finish: (() => void) | null = null;
  let writes = 0;
  store.write = (...file) => {
    writes += 1;
    return new Promise<void>((resolve) => (finish = resolve)).then(() => write(...file));
  };
  fireEvent.click(button("Add first block"));
  fireEvent.click(button(/Endurance/));

  const add = button("Add block");
  fireEvent.click(add);
  fireEvent.click(add);

  await waitFor(() => expect(finish).not.toBeNull());
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.click(screen.getByRole("dialog"));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(add.disabled).toBe(true);
  expect(button("Cancel").disabled).toBe(true);
  expect(power().readOnly).toBe(true);
  expect(duration().readOnly).toBe(true);
  expect(button("Increase power by 5 watts").disabled).toBe(true);
  expect(button("Decrease duration by 30 seconds").disabled).toBe(true);
  expect(zoneRadio("Z5 VO2max").disabled).toBe(true);
  expect(blockNames()).toEqual([]);

  (finish as unknown as () => void)();

  await noSheet();
  expect(writes).toBe(1);
  expect(blockNames()).toHaveLength(1);
});

test("if a block cannot be saved, the sheet says so and the same sheet can try again", async () => {
  const { store } = openBuilder();
  const write = store.write;
  store.write = () => Promise.reject(new Error("disk full"));
  fireEvent.click(button("Add first block"));
  fireEvent.click(button(/Endurance/));
  type(power(), "140");

  fireEvent.click(button("Add block"));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "The block could not be saved. Try again.",
  );
  expect(power().value).toBe("140 W");
  expect(blockNames()).toEqual([]);

  store.write = write;
  fireEvent.click(button("Add block"));
  await noSheet();
  expect(blockNames()).toEqual(["Block 1 of 1: Z2 Endurance, 140 W, 10:00"]);
});

test("if a block cannot be deleted, it stays and the sheet says so", async () => {
  const { store } = openBuilder([steady(135, 600)]);
  store.write = () => Promise.reject(new Error("disk full"));

  fireEvent.click(button(/^Block 1 of 1/));
  fireEvent.click(button(/^Delete block/));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "The block could not be deleted. Try again.",
  );
  expect(screen.getByRole("dialog", { name: "Block 1 of 1" })).toBeTruthy();
  expect(blockNames()).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(button(/^Delete block/).disabled).toBe(false);
});

test("if the workout cannot be cleared, it stays and the sheet says so", async () => {
  const { store } = openBuilder([steady(135, 600)]);
  store.write = () => Promise.reject(new Error("disk full"));

  fireEvent.click(button("Clear"));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear" }));

  expect((await screen.findByRole("alert")).textContent).toBe(
    "The workout could not be cleared. Try again.",
  );
  expect(blockNames()).toHaveLength(1);
});

test("if a deleted block cannot be put back, the message says so and offers to try again", async () => {
  const { store } = openBuilder([steady(135, 600), steady(170, 300)]);
  const write = store.write;
  fireEvent.click(button(/^Block 1 of 2/));
  fireEvent.click(button(/^Delete block/));
  await noSheet();

  store.write = () => Promise.reject(new Error("disk full"));
  fireEvent.click(button("Undo"));

  expect(await screen.findByText("The block could not be put back")).toBeTruthy();
  expect(blockNames()).toHaveLength(1);

  store.write = write;
  fireEvent.click(button("Try again"));
  await waitFor(() => expect(blockNames()).toHaveLength(2));
  expect(screen.getByRole("status").textContent).toBe("");
});

test("a tiny block between long blocks opens its own actions through the list", async () => {
  const { store } = openBuilder([steady(135, 10800), steady(105, 30), steady(200, 10800)]);
  fireEvent.click(button("Blocks"));
  fireEvent.click(inSheet(/^Block 2 .*0:30/));
  expect(screen.getByRole("dialog", { name: "Block 2 of 3" })).toBeTruthy();
  fireEvent.click(inSheet(/^Delete block/));
  await noSheet();
  expect(savedBlocks(store)).toEqual([steady(135, 10800), steady(200, 10800)]);
  expect(screen.queryByRole("button", { name: "Blocks" })).toBeNull();
});

test("a 61-minute workout is drawn at the scale of a 59-minute one", () => {
  const width = (blocks: Block[]) => {
    const { unmount } = openBuilder(blocks);
    const first = screen.getByRole("button", { name: /^Block 1 of/ }).style.width;
    const content = screen.getByRole("button", { name: /^Block 1 of/ }).parentElement?.style.width;
    unmount();
    return { first, content };
  };
  const short = width([steady(135, 600), steady(105, 2940)]);
  const long = width([steady(135, 600), steady(105, 3060)]);
  // The content grows by the 2 minutes; a 10-minute block keeps its px.
  const px = (value: string | undefined) => Number.parseFloat(value ?? "");
  const share = (size: { first: string; content: string | undefined }) =>
    (px(size.first) / 100) * px(size.content);
  expect(share(long)).toBeCloseTo(share(short), 3);
  expect(px(long.content)).toBeGreaterThan(px(short.content));
});

test("the graph reopens where it was for the same blocks, and at the start for others", () => {
  const long = [steady(135, 600), steady(105, 3060)];
  const scroller = () => screen.getByRole("group", { name: /^Workout graph:/ });
  const first = openBuilder(long);
  scroller().scrollLeft = 200;
  fireEvent.scroll(scroller());
  first.unmount();

  // The blocks it was scrolled over: where it was.
  const again = openBuilder(long);
  expect(scroller().scrollLeft).toBe(200);
  again.unmount();

  // Other blocks (an import, Edit or Duplicate of another workout): the start.
  openBuilder([steady(135, 600), steady(105, 6000)]);
  expect(scroller().scrollLeft).toBe(0);
  expect(
    screen
      .getByRole("slider", { name: "Part of the workout on screen" })
      .getAttribute("aria-valuetext"),
  ).toMatch(/^0:00 to 30:00/);
});
