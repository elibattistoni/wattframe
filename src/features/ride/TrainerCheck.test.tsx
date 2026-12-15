import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { aTrainer, noRideWith, realDevices, simulatedDevices } from "../../test/devices";
import { checkTrainer, TrainerNotice } from "./TrainerCheck";

const withTrainer = (changes: Parameters<typeof aTrainer>[0]) =>
  noRideWith(realDevices({ trainer: aTrainer(changes) }));

test("only a connected trainer that takes a target power lets a ride start", () => {
  expect(checkTrainer(withTrainer({}), "on")).toBe("usable");
  expect(checkTrainer(withTrainer({ state: "idle", phase: "idle" }), "on")).toBe("not_connected");
  expect(checkTrainer(withTrainer({ state: "reconnecting", phase: "connecting" }), "on")).toBe(
    "connecting",
  );
  expect(checkTrainer(withTrainer({ targetPower: false }), "on")).toBe("no_control");
});

test("with no trainer added rides use the simulated one; before the state is read the engine decides", () => {
  expect(checkTrainer(noRideWith(simulatedDevices), "on")).toBe("usable");
  expect(checkTrainer(null, "on")).toBe("usable");
});

test("with Bluetooth off no real trainer is usable, whatever the engine last heard; the demo is", () => {
  expect(checkTrainer(withTrainer({}), "off")).toBe("bluetooth_off");
  expect(checkTrainer(withTrainer({}), "unavailable")).toBe("no_bluetooth");
  expect(checkTrainer(withTrainer({ state: "reconnecting" }), "off")).toBe("bluetooth_off");
  // Not read yet: the engine decides.
  expect(checkTrainer(withTrainer({}), null)).toBe("usable");
  expect(checkTrainer(noRideWith(simulatedDevices), "off")).toBe("usable");
});

test("with Bluetooth off the notice says so and opens the Devices sheet", () => {
  const open = vi.fn();
  render(<TrainerNotice state={withTrainer({})} bluetooth="off" onOpenDevices={open} />);
  expect(screen.getByRole("status").textContent).toContain(
    "Bluetooth is off Turn it on, then connect your trainer.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Devices" }));
  expect(open).toHaveBeenCalledTimes(1);
});

test("the notice says what is wrong and opens the Devices sheet", () => {
  const open = vi.fn();
  const { rerender } = render(
    <TrainerNotice
      state={withTrainer({ state: "idle", phase: "idle" })}
      bluetooth="on"
      onOpenDevices={open}
    />,
  );
  expect(screen.getByRole("status").textContent).toContain(
    "Trainer not connected Pedal to wake it, then connect.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  expect(open).toHaveBeenCalledTimes(1);

  rerender(
    <TrainerNotice
      state={withTrainer({ targetPower: false })}
      bluetooth="on"
      onOpenDevices={open}
    />,
  );
  expect(screen.getByRole("status").textContent).toContain("WattFrame can’t control this trainer");
  fireEvent.click(screen.getByRole("button", { name: "Devices" }));
  expect(open).toHaveBeenCalledTimes(2);

  rerender(<TrainerNotice state={withTrainer({})} bluetooth="on" onOpenDevices={open} />);
  expect(screen.getByRole("status").textContent).toBe("");
});

test("the demo label shows only with the simulated trainer", () => {
  const { rerender } = render(
    <TrainerNotice
      state={noRideWith(simulatedDevices)}
      bluetooth="on"
      onOpenDevices={() => undefined}
    />,
  );
  expect(screen.getByText("Simulated trainer")).toBeTruthy();
  rerender(
    <TrainerNotice state={withTrainer({})} bluetooth="on" onOpenDevices={() => undefined} />,
  );
  expect(screen.queryByText("Simulated trainer")).toBeNull();
  // Nothing is claimed until the engine is read.
  rerender(<TrainerNotice state={null} bluetooth="on" onOpenDevices={() => undefined} />);
  expect(screen.queryByText("Simulated trainer")).toBeNull();
});
