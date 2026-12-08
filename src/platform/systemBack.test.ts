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

test("removing a handler twice removes it once", () => {
  const navigation = vi.fn(() => true);
  cleanups.push(addBackHandler(navigation));
  const remove = addBackHandler(() => true);
  remove();
  remove();

  expect(dispatchBack()).toBe(true);
  expect(navigation).toHaveBeenCalledOnce();
});

test("a handler added twice is two registrations: removing the first keeps the order of the rest", () => {
  const calls: string[] = [];
  const same = () => {
    calls.push("same");
    return true;
  };
  const removeFirst = addBackHandler(same);
  cleanups.push(
    addBackHandler(() => {
      calls.push("middle");
      return true;
    }),
    addBackHandler(same),
  );

  removeFirst();

  expect(dispatchBack()).toBe(true);
  expect(calls).toEqual(["same"]);
});

test("a handler that removes a lower one while it runs is asked once, and the removed one not at all", () => {
  const lower = vi.fn(() => true);
  const removeLower = addBackHandler(lower);
  const top = vi.fn(() => {
    removeLower();
    return false;
  });
  cleanups.push(addBackHandler(top));

  expect(dispatchBack()).toBe(false);
  expect(top).toHaveBeenCalledOnce();
  expect(lower).not.toHaveBeenCalled();
});

test("in a browser the Escape key stands in for system back", () => {
  const handler = vi.fn(() => true);
  cleanups.push(addBackHandler(handler), listenToSystemBack());

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));

  expect(handler).toHaveBeenCalledOnce();
});
