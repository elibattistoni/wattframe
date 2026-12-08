import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";

/**
 * Android's system back (the back gesture or button).
 *
 * Whoever is on top handles it: an open sheet first, the navigation last.
 * A handler returns true when it handled the event; otherwise the next one is asked.
 *
 * With the keyboard open, Android closes the keyboard first and the app is not told.
 */
export type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

/** Adds a handler on top of the others. Returns the function that removes it. */
export function addBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const index = handlers.lastIndexOf(handler);
    if (index !== -1) handlers.splice(index, 1);
  };
}

/** Asks the handlers, newest first. Returns true if one of them handled the event. */
export function dispatchBack(): boolean {
  for (let index = handlers.length - 1; index >= 0; index -= 1) {
    if (handlers[index]?.()) return true;
  }
  return false;
}

/**
 * Starts listening. On Android this is the system back event; once the app listens to it,
 * Android no longer closes the app by itself. In a browser the Escape key stands in for it.
 * Returns the function that stops listening.
 */
export function listenToSystemBack(): () => void {
  if (Capacitor.isNativePlatform()) {
    const listener = CapacitorApp.addListener("backButton", () => {
      dispatchBack();
    });
    return () => {
      void listener.then((handle) => handle.remove());
    };
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && dispatchBack()) event.preventDefault();
  };
  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}

/**
 * Leaves the app the way Android 12 and later do on back from the first screen:
 * the app goes to the background and keeps its state. In a browser it does nothing.
 */
export function leaveApp(): void {
  if (Capacitor.isNativePlatform()) void CapacitorApp.minimizeApp();
}
