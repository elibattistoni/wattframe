import { afterEach, expect, test, vi } from "vitest";
import { addBackHandler, dispatchBack, listenToSystemBack } from "./systemBack";

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

test("nothing handles back when there is no handler", () => {
  expect(dispatchBack()).toBe(false);
});

test("the newest handler is asked first and stops the others", () => {
  const calls: string[] = [];
  cleanups.push(
    addBackHandler(() => {
      calls.push("navigation");
      return true;
    }),
    addBackHandler(() => {
      calls.push("sheet");
      return true;
    }),
  );

  expect(dispatchBack()).toBe(true);
  expect(calls).toEqual(["sheet"]);
});

test("a handler that does not handle back passes it on", () => {
  const navigation = vi.fn(() => true);
  cleanups.push(
    addBackHandler(navigation),
    addBackHandler(() => false),
  );

  expect(dispatchBack()).toBe(true);
  expect(navigation).toHaveBeenCalledOnce();
});

test("a removed handler is no longer asked", () => {
  const handler = vi.fn(() => true);
  const remove = addBackHandler(handler);
  remove();

  expect(dispatchBack()).toBe(false);
  expect(handler).not.toHaveBeenCalled();
});

test("in a browser the Escape key stands in for system back", () => {
  const handler = vi.fn(() => true);
  cleanups.push(addBackHandler(handler), listenToSystemBack());

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));

  expect(handler).toHaveBeenCalledOnce();
});
