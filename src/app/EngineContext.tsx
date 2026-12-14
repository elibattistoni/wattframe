import { createContext, use, useEffect, useRef, useState } from "react";
import {
  engineFollower,
  startAndSettle,
  type EngineFollower,
  type EngineState,
  type SettledStartAnswer,
  type StartRequest,
} from "../platform/engine";

interface EngineContextValue {
  /** The engine's state as last read; null until the first read answers. */
  state: EngineState | null;
  /** Reads the state again: after a command, so the view shows what it did. */
  refresh: () => void;
  /**
   * Starts a ride. While a start is on its way, another call gets its answer instead of
   * sending a second one, even from a view that was left and opened again meanwhile. A start
   * that waits for the trainer to grant control (a real trainer) answers once it began or
   * was refused (`startAndSettle`).
   */
  startRide: (request: StartRequest) => Promise<SettledStartAnswer>;
  /** True while a start is on its way, also while it waits for the trainer. */
  starting: boolean;
}

const EngineContext = createContext<EngineContextValue | null>(null);

/**
 * Follows the engine for as long as the app runs, whatever view is shown, so a view that
 * opens finds the ride as it is (a ride keeps running while the rider is elsewhere) and the
 * shell can know whether a ride exists.
 */
export function EngineProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<EngineState | null>(null);
  const follower = useRef<EngineFollower | null>(null);

  useEffect(() => {
    const following = engineFollower(setState);
    follower.current = following;
    return () => {
      following.stop();
      if (follower.current === following) follower.current = null;
    };
  }, []);

  const pendingStart = useRef<Promise<SettledStartAnswer> | null>(null);
  const [starting, setStarting] = useState(false);
  function startRide(request: StartRequest): Promise<SettledStartAnswer> {
    pendingStart.current ??= (async () => {
      setStarting(true);
      try {
        return await startAndSettle(request);
      } finally {
        pendingStart.current = null;
        setStarting(false);
      }
    })();
    return pendingStart.current;
  }

  const value: EngineContextValue = {
    state,
    refresh: () => follower.current?.read(),
    startRide,
    starting,
  };
  return <EngineContext value={value}>{children}</EngineContext>;
}

export function useEngine(): EngineContextValue {
  const value = use(EngineContext);
  if (!value) throw new Error("useEngine needs an EngineProvider above it");
  return value;
}
