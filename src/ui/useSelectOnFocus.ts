import { useRef } from "react";

/** Wait for the browser to place its caret, but never select over a new keystroke. */
export function useSelectOnFocus() {
  const frame = useRef(0);

  function cancel() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  }

  function select(field: HTMLInputElement) {
    cancel();
    if (field.readOnly) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      // A sheet may close or start saving before the frame runs.
      if (field.isConnected && !field.readOnly) field.select();
    });
  }

  // onInput also catches a keystroke that leaves the same text behind.
  return {
    onFocus: (event: React.FocusEvent<HTMLInputElement>) => select(event.currentTarget),
    onInput: cancel,
    onBlur: cancel,
  };
}
