import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { Message } from "./Message";

test("a message that comes with the view fills its status line a frame later, so it is announced", async () => {
  render(<Message text="Saved, but the Builder could not be emptied" tone="problem" />);

  const status = screen.getByRole("status");
  expect(status.textContent).toBe("");

  expect(await screen.findByText("Saved, but the Builder could not be emptied")).toBeTruthy();
  expect(status.textContent).toBe("Saved, but the Builder could not be emptied");
});

test("a status line that came empty shows a new text at once", () => {
  const { rerender } = render(<Message text={null} />);
  const status = screen.getByRole("status");

  rerender(<Message text="Block deleted" />);
  expect(status.textContent).toBe("Block deleted");
});
