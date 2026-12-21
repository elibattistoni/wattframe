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

function type(input: HTMLInputElement, text: string) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

test("new intervals: 5 rounds of 3:00 in Z5 and 3:00 in Z1, 30:00 in all", () => {
  open(newIntervals(FTP));
  expect(screen.getByRole("dialog", { name: "Intervals" })).toBeTruthy();
  expect(within(sheet()).getByText("New block · after block 1 · 30:00 total")).toBeTruthy();
  // The power a tap on the zone gives, as in the zone block's sheet.
  expect(field("Work power in watts").value).toBe("230 W");
  expect(field("Work duration").value).toBe("3:00");
  expect(field("Recovery power in watts").value).toBe("105 W");
  expect(field("Recovery duration").value).toBe("3:00");
  expect(field("Number of repeats").value).toBe("5 ×");
  const work = within(sheet()).getByRole("radiogroup", { name: "Work zone" });
  expect(within(work).getByRole<HTMLInputElement>("radio", { name: "Z5 VO2max" }).checked).toBe(
    true,
  );
  const recovery = within(sheet()).getByRole("radiogroup", { name: "Recovery zone" });
  expect(
    within(recovery).getByRole<HTMLInputElement>("radio", { name: "Z1 Recovery" }).checked,
  ).toBe(true);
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
  type(field("Work power in watts"), "189");
  type(field("Work duration"), "12");
  type(field("Recovery power in watts"), "103 W");
  type(field("Recovery duration"), "4:00");
  type(field("Number of repeats"), "3");
  expect(within(sheet()).getByText("New block · after block 1 · 48:00 total")).toBeTruthy();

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
  fireEvent.click(button("Decrease work duration by 15 seconds"));
  expect(field("Work duration").value).toBe("2:45");
  type(field("Work duration"), "0:20");
  expect(field("Work duration").value).toBe("0:15");
  expect(button("Decrease work duration by 15 seconds").disabled).toBe(true);
  type(field("Recovery duration"), "75");
  expect(field("Recovery duration").value).toBe("1:00:00");
  expect(button("Increase recovery duration by 15 seconds").disabled).toBe(true);
});

test("a tap on a zone jumps the power into it; the zone follows a typed power", () => {
  open(newIntervals(FTP));
  const work = within(sheet()).getByRole("radiogroup", { name: "Work zone" });
  fireEvent.click(within(work).getByRole("radio", { name: "Z4 Threshold" }));
  expect(field("Work power in watts").value).toBe("200 W");
  type(field("Work power in watts"), "260");
  expect(within(work).getByRole<HTMLInputElement>("radio", { name: "Z6 Anaerobic" }).checked).toBe(
    true,
  );
  // Never above 150 % of the FTP.
  type(field("Work power in watts"), "999");
  expect(field("Work power in watts").value).toBe("307 W");
});

test("rounds stop where the block would last more than 3 hours", () => {
  open({ ...sweetSpot, repeats: 11 });
  expect(within(sheet()).getByText("at most 11 in 3 hours")).toBeTruthy();
  expect(button("More repeats").disabled).toBe(true);
  type(field("Number of repeats"), "40");
  expect(field("Number of repeats").value).toBe("11 ×");
  // A longer work lowers the rounds at once: 12:15 + 4:00 fits 11 times, 15:00 + 4:00 9 times.
  type(field("Work duration"), "15");
  expect(field("Number of repeats").value).toBe("9 ×");
  expect(within(sheet()).getByText(/^New block · after block 1 · 2:51:00 total$/)).toBeTruthy();
});

test("1 to 50 rounds when they fit", () => {
  const short = { power: powerOf(230, FTP), seconds: 45 };
  open({ ...newIntervals(FTP), steps: [short, short], repeats: 1 });
  expect(button("Fewer repeats").disabled).toBe(true);
  expect(within(sheet()).getByText("work + recovery, × times")).toBeTruthy();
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
  const three: IntervalsBlock = {
    type: "intervals",
    steps: [
      { power: powerOf(225, FTP), seconds: 60 },
      { power: 0.9221, seconds: 120 },
      { power: powerOf(105, FTP), seconds: 120 },
    ],
    repeats: 4,
  };
  const { onSave, onClose } = open(three, "edit");
  expect(preview().getAttribute("aria-label")).toBe(
    "Preview: 4 rounds of 1:00 at 225 watts, 2:00 at 189 watts and 2:00 at 105 watts",
  );
  expect(bars()).toHaveLength(12);
  // 5:00 a round fits 36 times; 60:00 in its last step only twice.
  expect(within(sheet()).getByText("at most 36 in 3 hours")).toBeTruthy();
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
