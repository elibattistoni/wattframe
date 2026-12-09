import { createContext, use, useEffect, useRef, useState } from "react";
import { engineFollower, type EngineFollower, type EngineState } from "../platform/engine";

interface EngineContextValue {
  /** The engine's state as last read; null until the first read answers. */
  state: EngineState | null;
  /** Reads the state again: after a command, so the view shows what it did. */
  refresh: () => void;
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

  const value: EngineContextValue = { state, refresh: () => follower.current?.read() };
  return <EngineContext value={value}>{children}</EngineContext>;
}

export function useEngine(): EngineContextValue {
  const value = use(EngineContext);
  if (!value) throw new Error("useEngine needs an EngineProvider above it");
  return value;
}
