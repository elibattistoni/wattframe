/**
 * Whether the rider last used a keyboard, kept on the page's root element as
 * `data-input="keyboard"`, for focus marks that must show only with a keyboard.
 *
 * The browser's own `:focus-visible` is not enough for the focus the app moves itself (a
 * view's title, a sheet): Chromium shows it as keyboard focus when nothing was pressed or
 * touched since the page loaded. On Android that happens whenever the page loads again
 * while a ride or a sheet is there, e.g. after the navigation mode changed or the app was
 * closed during a ride (WF-34).
 *
 * A key counts unless it types into a text field: the on-screen keyboard sends keys there
 * too. Tab counts everywhere, since it moves the focus. A touch, a pen or a mouse ends it.
 * Android's system back reaches the page as no key at all.
 */
export const INPUT_ATTRIBUTE = "data-input";

function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  if (!(target instanceof HTMLInputElement)) return false;
  return !["button", "checkbox", "radio", "range", "reset", "submit", "color", "file"].includes(
    target.type,
  );
}

/** Starts following the input. Returns the function that stops it. */
export function trackInputMode(doc: Document = document): () => void {
  const root = doc.documentElement;
  const onKeyDown = (event: KeyboardEvent) => {
    // An input method's key, such as a letter being composed on the on-screen keyboard.
    if (event.isComposing || event.key === "Unidentified" || event.key === "Process") return;
    if (event.key !== "Tab" && typesText(event.target)) return;
    root.setAttribute(INPUT_ATTRIBUTE, "keyboard");
  };
  const onPointerDown = () => root.removeAttribute(INPUT_ATTRIBUTE);
  // Captured, so a handler that stops the event cannot hide it.
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("pointerdown", onPointerDown, true);
  return () => {
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("pointerdown", onPointerDown, true);
    root.removeAttribute(INPUT_ATTRIBUTE);
  };
}
