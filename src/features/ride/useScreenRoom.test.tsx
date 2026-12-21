import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useScreenRoom } from "./useMediaQuery";

/** Lays the probe out [height] px high, its 100 px font computed as Android's text size makes it. */
function screen(height: number, textSize = 1) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ width: 0, height }),
  );
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
    const style = computed(element);
    if (!(element instanceof HTMLElement) || element.style.fontSize !== "100px") return style;
    return { ...style, fontSize: `${100 * textSize}px` } as CSSStyleDeclaration;
  });
}

afterEach(() => vi.restoreAllMocks());

describe("useScreenRoom", () => {
  it("is not low with 752 px of room at 100 % text", () => {
    screen(752);
    const { result } = renderHook(() => useScreenRoom(700));
    expect(result.current).toEqual({ low: false, textScale: 1 });
  });

  it("is low with 700 px of room or less", () => {
    screen(700);
    const { result } = renderHook(() => useScreenRoom(700));
    expect(result.current.low).toBe(true);
  });

  it("grows the limit with the text size: 752 px at 130 % text is low", () => {
    screen(752, 1.3);
    const { result } = renderHook(() => useScreenRoom(700));
    expect(result.current).toEqual({ low: true, textScale: 1.3 });
  });

  it("keeps the limit at a text size under 100 %: 650 px at 85 % text is low", () => {
    screen(650, 0.85);
    const { result } = renderHook(() => useScreenRoom(700));
    expect(result.current).toEqual({ low: true, textScale: 0.85 });
  });

  it("is not low where nothing is laid out", () => {
    screen(0);
    const { result } = renderHook(() => useScreenRoom(700));
    expect(result.current.low).toBe(false);
  });

  it("takes its probe away when it ends", () => {
    screen(752);
    const probes = () => document.querySelectorAll('body > [aria-hidden="true"]').length;
    const { unmount } = renderHook(() => useScreenRoom(700));
    expect(probes()).toBe(1);
    unmount();
    expect(probes()).toBe(0);
  });
});
