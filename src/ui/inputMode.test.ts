import { afterEach, beforeEach, expect, test } from "vitest";
import { INPUT_ATTRIBUTE, trackInputMode } from "./inputMode";

let stop: () => void;
beforeEach(() => {
  stop = trackInputMode();
});
afterEach(() => {
  stop();
  document.body.replaceChildren();
});

const mode = () => document.documentElement.getAttribute(INPUT_ATTRIBUTE);

function key(target: EventTarget, init: KeyboardEventInit) {
  target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
}

function field(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body.firstElementChild as HTMLElement;
}

test("nothing pressed or touched yet is not the keyboard", () => {
  expect(mode()).toBeNull();
});

test("a key outside a text field is the keyboard; a touch ends it", () => {
  key(document.body, { key: "ArrowDown" });
  expect(mode()).toBe("keyboard");

  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(mode()).toBeNull();
});

test("typing in a text field is not the keyboard: the on-screen keyboard does it too", () => {
  for (const html of ['<input type="text">', '<input type="number">', "<textarea></textarea>"]) {
    key(field(html), { key: "Enter" });
    expect(mode(), html).toBeNull();
  }
});

test("Tab is the keyboard, also from a text field", () => {
  key(field('<input type="text">'), { key: "Tab" });
  expect(mode()).toBe("keyboard");
});

test("a key on a radio or a checkbox is the keyboard", () => {
  key(field('<input type="radio">'), { key: "ArrowDown" });
  expect(mode()).toBe("keyboard");
});

test("an input method's key is not the keyboard", () => {
  key(document.body, { key: "Unidentified" });
  key(document.body, { key: "a", isComposing: true });
  expect(mode()).toBeNull();
});

test("a key that a handler stops still counts", () => {
  const button = field("<button>Go</button>");
  button.addEventListener("keydown", (event) => event.stopPropagation());
  key(button, { key: "Enter" });
  expect(mode()).toBe("keyboard");
});

test("stopping removes the listeners and the mark", () => {
  key(document.body, { key: "Tab" });
  stop();
  expect(mode()).toBeNull();
  key(document.body, { key: "Tab" });
  expect(mode()).toBeNull();
  stop = trackInputMode();
});
