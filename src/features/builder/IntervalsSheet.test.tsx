import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { newIntervals, powerOf, type IntervalsBlock } from "../../domain/workout";
import { IntervalsPreview } from "./IntervalsPreview";
import { IntervalsSheet } from "./IntervalsSheet";

const FTP = 205;
const sweetSpot: IntervalsBlock = {
  type: "intervals",
  steps: [
    { power: powerOf(189, FTP), seconds: 720 },
    { power: powerOf(103, FTP), seconds: 240 },
  ],
  repeats: 3,
};

function open(block: IntervalsBlock, mode: "add" | "edit" = "add") {
  const onSave = vi.fn<(block: IntervalsBlock) => Promise<void>>(() => Promise.resolve());
  const onClose = vi.fn();
  render(
    <IntervalsSheet
      mode={mode}
      place="New block · after block 1"
      ftp={FTP}
      block={block}
      onSave={onSave}
      onClose={onClose}
    />,
  );
  return { onSave, onClose };
}

const sheet = () => screen.getByRole("dialog");
const button = (name: string | RegExp) =>
  within(sheet()).getByRole<HTMLButtonElement>("button", { name });
const field = (name: string) => within(sheet()).getByRole<HTMLInputElement>("textbox", { name });
const preview = () => within(sheet()).getByRole("img", { name: /^Preview:/ });
const bars = () => Array.from(preview().querySelectorAll("rect"));

/** The steps in one line each, in order: every one but the open step. */
const closed = () =>
  within(sheet())
    .getAllByRole("button", { name: /^Step \d of \d: / })
    .map((row) => row.getAttribute("aria-label"));
const openStep = (number: number) =>
  fireEvent.click(button(new RegExp(`^Step ${number} of \\d: `)));
/** The open step's card, by the name a screen reader gives it. */
const card = (name: string) => within(sheet()).getByRole("group", { name });

const three: IntervalsBlock = {
  type: "intervals",
  steps: [
    { power: powerOf(225, FTP), seconds: 60 },
    { power: 0.9221, seconds: 120 },
    { power: powerOf(105, FTP), seconds: 120 },
  ],
  repeats: 4,
};

function type(input: HTMLInputElement, text: string) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

test("new intervals: 5 rounds of 3:00 in Z5 and 3:00 in Z1, 30:00 in all", () => {
  open(newIntervals(FTP));
  expect(screen.getByRole("dialog", { name: "Intervals" })).toBeTruthy();
  expect(within(sheet()).getByText("New block · after block 1")).toBeTruthy();
  expect(within(sheet()).getByText("30:00 total")).toBeTruthy();
  expect(within(sheet()).getByText("2 steps · 6:00")).toBeTruthy();
  // The first step is open, the second a line. The power a tap on the zone gives, as in the zone block's sheet.
  expect(field("Step 1 power in watts").value).toBe("230 W");
  expect(field("Step 1 duration").value).toBe("3:00");
  const zones = within(card("Step 1 of 2")).getByRole("radiogroup", { name: "Step 1 zone" });
  expect(within(zones).getByRole<HTMLInputElement>("radio", { name: "Z5 VO2max" }).checked).toBe(
    true,
  );
  expect(closed()).toEqual(["Step 2 of 2: Z1 Recovery, 105 W, 3:00. Edit"]);
  expect(field("Number of repeats").value).toBe("5 ×");
  expect(preview().getAttribute("aria-label")).toBe(
    "Preview: 5 rounds of 3:00 at 230 watts and 3:00 at 105 watts",
  );
  expect(bars().map((bar) => bar.getAttribute("data-zone"))).toEqual(
    Array.from({ length: 5 }, () => ["5", "1"]).flat(),
  );
  expect(button("Add intervals")).toBeTruthy();
});

test("Sweet Spot 3×12 is saved as typed, and an unchanged power keeps its share", async () => {
  const { onSave, onClose } = open(newIntervals(FTP));
  type(field("Step 1 power in watts"), "189");
  type(field("Step 1 duration"), "12");
  openStep(2);
  type(field("Step 2 power in watts"), "103 W");
  type(field("Step 2 duration"), "4:00");
  type(field("Number of repeats"), "3");
  expect(within(sheet()).getByText("48:00 total")).toBeTruthy();

  fireEvent.click(button("Add intervals"));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onSave).toHaveBeenCalledWith(sweetSpot);
});

test("editing keeps the shares of the powers that were not touched", async () => {
  const kept = {
    ...sweetSpot,
    steps: [{ power: 0.9221, seconds: 720 }, ...sweetSpot.steps.slice(1)],
  };
  const { onSave, onClose } = open(kept, "edit");
  expect(screen.getByRole("dialog", { name: "Edit intervals" })).toBeTruthy();
  fireEvent.click(button("More repeats"));
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onSave).toHaveBeenCalledWith({ ...kept, repeats: 4 });
});

test("durations move in steps of 15 s, from 0:15 to 60:00 (shown as 1:00:00)", () => {
  open(newIntervals(FTP));
  fireEvent.click(button("Decrease step 1 duration by 15 seconds"));
  expect(field("Step 1 duration").value).toBe("2:45");
  type(field("Step 1 duration"), "0:20");
  expect(field("Step 1 duration").value).toBe("0:15");
  expect(button("Decrease step 1 duration by 15 seconds").disabled).toBe(true);
  openStep(2);
  type(field("Step 2 duration"), "75");
  expect(field("Step 2 duration").value).toBe("1:00:00");
  expect(button("Increase step 2 duration by 15 seconds").disabled).toBe(true);
});

test("a tap on a zone jumps the power into it; the zone follows a typed power", () => {
  open(newIntervals(FTP));
  const work = within(sheet()).getByRole("radiogroup", { name: "Step 1 zone" });
  fireEvent.click(within(work).getByRole("radio", { name: "Z4 Threshold" }));
  expect(field("Step 1 power in watts").value).toBe("200 W");
  type(field("Step 1 power in watts"), "260");
  expect(within(work).getByRole<HTMLInputElement>("radio", { name: "Z6 Anaerobic" }).checked).toBe(
    true,
  );
  // Never above 150 % of the FTP.
  type(field("Step 1 power in watts"), "999");
  expect(field("Step 1 power in watts").value).toBe("307 W");
});

test("rounds stop where the block would last more than 3 hours", () => {
  open({ ...sweetSpot, repeats: 11 });
  expect(within(sheet()).getByText("at most 11 in 3 hours")).toBeTruthy();
  expect(button("More repeats").disabled).toBe(true);
  type(field("Number of repeats"), "40");
  expect(field("Number of repeats").value).toBe("11 ×");
  // A longer step lowers the rounds at once: 12:15 + 4:00 fits 11 times, 15:00 + 4:00 9 times.
  type(field("Step 1 duration"), "15");
  expect(field("Number of repeats").value).toBe("9 ×");
  expect(within(sheet()).getByText("2:51:00 total")).toBeTruthy();
});

test("1 to 50 rounds when they fit", () => {
  const short = { power: powerOf(230, FTP), seconds: 45 };
  open({ ...newIntervals(FTP), steps: [short, short], repeats: 1 });
  expect(button("Fewer repeats").disabled).toBe(true);
  expect(within(sheet()).getByText("the round, × times")).toBeTruthy();
  type(field("Number of repeats"), "50x");
  expect(field("Number of repeats").value).toBe("50 ×");
  expect(button("More repeats").disabled).toBe(true);
  type(field("Number of repeats"), "0");
  expect(field("Number of repeats").value).toBe("1 ×");
  expect(preview().getAttribute("aria-label")).toBe(
    "Preview: 1 round of 0:45 at 230 watts and 0:45 at 230 watts",
  );
});

test("3:00 and 3:00 fit 30 rounds in 3 hours, and the Repeats row says so", () => {
  open(newIntervals(FTP));
  expect(within(sheet()).getByText("at most 30 in 3 hours")).toBeTruthy();
});

test("a round of three steps keeps them all, and each can be changed", async () => {
  const { onSave, onClose } = open(three, "edit");
  expect(preview().getAttribute("aria-label")).toBe(
    "Preview: 4 rounds of 1:00 at 225 watts, 2:00 at 189 watts and 2:00 at 105 watts",
  );
  expect(bars()).toHaveLength(12);
  // 5:00 a round fits 36 times; 60:00 in its last step only twice.
  expect(within(sheet()).getByText("at most 36 in 3 hours")).toBeTruthy();
  openStep(3);
  type(field("Step 3 duration"), "60");
  expect(field("Number of repeats").value).toBe("2 ×");
  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onSave).toHaveBeenCalledWith({
    ...three,
    steps: [...three.steps.slice(0, 2), { power: powerOf(105, FTP), seconds: 3600 }],
    repeats: 2,
  });
});

test("one step is open at a time, and the focus goes to the one that opens", () => {
  open(three, "edit");
  expect(closed()).toEqual([
    "Step 2 of 3: Z4 Threshold, 189 W, 2:00. Edit",
    "Step 3 of 3: Z1 Recovery, 105 W, 2:00. Edit",
  ]);
  openStep(3);
  expect(document.activeElement).toBe(card("Step 3 of 3"));
  expect(closed()).toEqual([
    "Step 1 of 3: Z5 VO2max, 225 W, 1:00. Edit",
    "Step 2 of 3: Z4 Threshold, 189 W, 2:00. Edit",
  ]);
});

test("Add step copies the last step, share included, and opens it; 6 steps are the most", async () => {
  const start = { ...three, steps: [...three.steps].reverse().slice(0, 2) };
  const { onSave, onClose } = open(start);
  fireEvent.click(button("Add step"));
  expect(document.activeElement).toBe(card("Step 3 of 3"));
  expect(field("Step 3 power in watts").value).toBe("189 W");
  expect(field("Step 3 duration").value).toBe("2:00");
  expect(within(sheet()).getByText("3 steps · 6:00")).toBeTruthy();

  for (const count of [4, 5, 6]) {
    expect(button("Add step").disabled).toBe(false);
    fireEvent.click(button("Add step"));
    expect(card(`Step ${count} of ${count}`)).toBeTruthy();
  }
  expect(button("Add step").disabled).toBe(true);

  fireEvent.click(button("Add intervals"));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  const copy = { power: 0.9221, seconds: 120 };
  expect(onSave).toHaveBeenCalledWith({
    ...start,
    steps: [start.steps[0], copy, copy, copy, copy, copy],
  });
});

test("a copy changes alone", () => {
  open(newIntervals(FTP));
  fireEvent.click(button("Add step"));
  type(field("Step 3 power in watts"), "150");
  expect(closed()).toEqual([
    "Step 1 of 3: Z5 VO2max, 230 W, 3:00. Edit",
    "Step 2 of 3: Z1 Recovery, 105 W, 3:00. Edit",
  ]);
});

test("a step moves earlier and later with its values, stays open and keeps the focus", async () => {
  const { onSave, onClose } = open(three, "edit");
  expect(button("Move step 1 earlier").disabled).toBe(true);
  fireEvent.click(button("Move step 1 later"));
  expect(document.activeElement).toBe(button("Move step 2 later"));
  expect(field("Step 2 power in watts").value).toBe("225 W");
  fireEvent.click(button("Move step 2 later"));
  // The arrow is now disabled, so the card takes the focus.
  expect(button("Move step 3 later").disabled).toBe(true);
  expect(document.activeElement).toBe(card("Step 3 of 3"));
  fireEvent.click(button("Move step 3 earlier"));
  expect(document.activeElement).toBe(button("Move step 2 earlier"));

  fireEvent.click(button("Save changes"));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  const [first, second, third] = three.steps;
  expect(onSave).toHaveBeenCalledWith({ ...three, steps: [second, first, third] });
});

test("the step that takes a removed one's place opens; 2 steps always stay", () => {
  open({ ...three, steps: [...three.steps, { power: powerOf(150, FTP), seconds: 30 }] }, "edit");
  openStep(2);
  fireEvent.click(button("Remove step 2"));
  expect(document.activeElement).toBe(card("Step 2 of 3"));
  expect(field("Step 2 power in watts").value).toBe("105 W");
  // After the last step there is none: the one before opens.
  openStep(3);
  fireEvent.click(button("Remove step 3"));
  expect(document.activeElement).toBe(card("Step 2 of 2"));
  expect(field("Step 2 power in watts").value).toBe("105 W");
  expect(button("Remove step 2").disabled).toBe(true);
  expect(within(sheet()).getByText("2 steps · 3:00")).toBeTruthy();
});

test("a step added to a full 3 hours lowers the rounds at once", () => {
  open({ ...newIntervals(FTP), repeats: 30 });
  fireEvent.click(button("Add step"));
  expect(field("Number of repeats").value).toBe("20 ×");
  expect(within(sheet()).getByText("at most 20 in 3 hours")).toBeTruthy();
  expect(within(sheet()).getByText("3:00:00 total")).toBeTruthy();
});

test("one round over 3 hours cannot be saved, and the sheet says why", () => {
  const hour = { power: 0.5, seconds: 3600 };
  const { onSave } = open({ type: "intervals", steps: [hour, hour, hour], repeats: 1 });
  expect(button("Add intervals").disabled).toBe(false);
  fireEvent.click(button("Add step"));
  expect(within(sheet()).getByRole("alert").textContent).toBe(
    "One round is longer than 3 hours. Shorten or remove a step.",
  );
  expect(within(sheet()).getByText("no round fits in 3 hours")).toBeTruthy();
  expect(button("Add intervals").disabled).toBe(true);
  fireEvent.submit(button("Add intervals").closest("form") as HTMLFormElement);
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(button("Remove step 4"));
  expect(within(sheet()).queryByRole("alert")).toBeNull();
  expect(button("Add intervals").disabled).toBe(false);
});

test("if the block cannot be saved the sheet stays open and says so", async () => {
  const onSave = vi.fn(() => Promise.reject(new Error("disk full")));
  const onClose = vi.fn();
  render(
    <IntervalsSheet
      mode="add"
      place="New block · first block"
      ftp={FTP}
      block={newIntervals(FTP)}
      onSave={onSave}
      onClose={onClose}
    />,
  );
  fireEvent.click(button("Add intervals"));
  expect((await within(sheet()).findByRole("alert")).textContent).toBe(
    "The block could not be saved. Try again.",
  );
  expect(onClose).not.toHaveBeenCalled();
});

test("the preview's bars never overlap and the last one ends inside the drawing", () => {
  // 50 × (3:15 + 0:15): a recovery is under half a unit wide.
  const { container } = render(
    <IntervalsPreview
      steps={[
        { watts: 225, seconds: 195 },
        { watts: 103, seconds: 15 },
      ]}
      repeats={50}
      ftp={205}
    />,
  );
  const bars = [...container.querySelectorAll("rect")].map((rect) => ({
    x: Number(rect.getAttribute("x")),
    width: Number(rect.getAttribute("width")),
  }));
  expect(bars).toHaveLength(100);
  for (const [i, bar] of bars.entries()) {
    expect(bar.width).toBeGreaterThan(0);
    const next = bars[i + 1];
    if (next) expect(bar.x + bar.width).toBeLessThanOrEqual(next.x + 1e-9);
  }
  const width = Number(container.querySelector("svg")?.getAttribute("viewBox")?.split(" ")[2]);
  expect((bars.at(-1)?.x ?? 0) + (bars.at(-1)?.width ?? 0)).toBeLessThanOrEqual(width + 1e-9);
});

test("a bar's height is its share of the FTP, full at 132 %, whatever the other steps are", () => {
  const { container } = render(
    <IntervalsPreview
      steps={[
        { watts: 300, seconds: 60 },
        { watts: 132, seconds: 60 },
        { watts: 0, seconds: 60 },
      ]}
      repeats={1}
      ftp={200}
    />,
  );
  const heights = [...container.querySelectorAll("rect")].map((rect) =>
    Number(rect.getAttribute("height")),
  );
  expect(heights[0]).toBe(36);
  expect(heights[1]).toBeCloseTo(18);
  expect(heights[2]).toBe(3);
});
