import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { aTrainer, noRideWith, realDevices, simulatedDevices } from "../../test/devices";
import { checkTrainer, TrainerNotice } from "./TrainerCheck";

const withTrainer = (changes: Parameters<typeof aTrainer>[0]) =>
  noRideWith(realDevices({ trainer: aTrainer(changes) }));

test("only a connected trainer that takes a target power lets a ride start", () => {
  expect(checkTrainer(withTrainer({}))).toBe("usable");
  expect(checkTrainer(withTrainer({ state: "idle", phase: "idle" }))).toBe("not_connected");
  expect(checkTrainer(withTrainer({ state: "reconnecting", phase: "connecting" }))).toBe(
    "connecting",
  );
  expect(checkTrainer(withTrainer({ targetPower: false }))).toBe("no_control");
});

test("with no trainer added rides use the simulated one; before the state is read the engine decides", () => {
  expect(checkTrainer(noRideWith(simulatedDevices))).toBe("usable");
  expect(checkTrainer(null)).toBe("usable");
});

test("the notice says what is wrong and opens the Devices sheet", () => {
  const open = vi.fn();
  const { rerender } = render(
    <TrainerNotice state={withTrainer({ state: "idle", phase: "idle" })} onOpenDevices={open} />,
  );
  expect(screen.getByRole("status").textContent).toContain(
    "Trainer not connected Pedal to wake it, then connect.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  expect(open).toHaveBeenCalledTimes(1);

  rerender(<TrainerNotice state={withTrainer({ targetPower: false })} onOpenDevices={open} />);
  expect(screen.getByRole("status").textContent).toContain("WattFrame can’t control this trainer");
  fireEvent.click(screen.getByRole("button", { name: "Devices" }));
  expect(open).toHaveBeenCalledTimes(2);

  rerender(<TrainerNotice state={withTrainer({})} onOpenDevices={open} />);
  expect(screen.getByRole("status").textContent).toBe("");
});

test("the demo label shows only with the simulated trainer", () => {
  const { rerender } = render(
    <TrainerNotice state={noRideWith(simulatedDevices)} onOpenDevices={() => undefined} />,
  );
  expect(screen.getByText("Simulated trainer")).toBeTruthy();
  rerender(<TrainerNotice state={withTrainer({})} onOpenDevices={() => undefined} />);
  expect(screen.queryByText("Simulated trainer")).toBeNull();
  // Nothing is claimed until the engine is read.
  rerender(<TrainerNotice state={null} onOpenDevices={() => undefined} />);
  expect(screen.queryByText("Simulated trainer")).toBeNull();
});
