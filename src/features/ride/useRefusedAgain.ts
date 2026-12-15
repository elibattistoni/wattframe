import { useState } from "react";
import type { EngineState } from "../../platform/engine";

/**
 * True after a Resume of a ride held for control was refused control again. The ride then is
 * as it was before the tap, so without this the tap would seem to have done nothing. It goes
 * with the next Resume, and once the ride or the trainer's link changes.
 */
export function useRefusedAgain(state: EngineState): boolean {
  const held =
    state.state === "hold" &&
    state.holdReason === "control_unavailable" &&
    state.trainer === "ready";
  const now = !held ? "other" : state.resuming ? "asking" : "held";
  const [seen, setSeen] = useState(now);
  const [refused, setRefused] = useState(false);
  if (now !== seen) {
    setSeen(now);
    setRefused(seen === "asking" && now === "held");
  }
  return refused;
}
