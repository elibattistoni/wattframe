import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { StepperField } from "./StepperField";

function renderField(watts: number) {
  render(
    <StepperField
      label="Power in watts"
      shown={`${watts} W`}
      typed={String(watts)}
      read={(text) => Number(text)}
      onChange={() => {}}
      down={{ label: "Less", value: null }}
      up={{ label: "More", value: null }}
      inputMode="numeric"
    />,
  );
  return screen.getByRole<HTMLInputElement>("textbox", { name: "Power in watts" });
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const isSelected = (field: HTMLInputElement) =>
  field.value !== "" && field.selectionStart === 0 && field.selectionEnd === field.value.length;

test("a frame after the focus the value is selected, so typing replaces it", async () => {
  const field = renderField(135);

  fireEvent.focus(field);
  expect(field.value).toBe("135");
  expect(isSelected(field)).toBe(false);
  await nextFrame();

  expect(isSelected(field)).toBe(true);
});

test("a keystroke before that frame cancels the selection, also one that leaves the same text", async () => {
  // 1 W in the field; the rider types "150". The first digit replaces the "1" with a "1".
  const field = renderField(1);

  fireEvent.focus(field);
  fireEvent.input(field, { target: { value: "1" } });
  await nextFrame();

  // Selected now, the "1" would be replaced by the "5" that follows: 50 W for 150 W.
  expect(isSelected(field)).toBe(false);
});

test("leaving the field before that frame cancels the selection", async () => {
  const field = renderField(135);

  fireEvent.focus(field);
  fireEvent.blur(field);
  await nextFrame();

  expect(field.value).toBe("135 W");
  expect(isSelected(field)).toBe(false);
});
