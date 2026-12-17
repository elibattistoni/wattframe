import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { useEffect, useEffectEvent } from "react";
import { engine } from "../platform/engine";

/**
 * Opens the ride whose "Workout complete" notification the rider tapped (R0.3 slice 12), also
 * when Android had closed the app meanwhile: asked at launch and at every return to the front.
 * Only the phone has notifications.
 */
export function useOpenedRide(onOpen: (rideId: string) => void) {
  const open = useEffectEvent(onOpen);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let here = true;
    const ask = () => {
      engine.takeOpenedRide().then(
        ({ rideId }) => {
          if (here && rideId !== null) open(rideId);
        },
        () => {
          // The app is open all the same, on the view it was on.
        },
      );
    };
    const handle = CapacitorApp.addListener("resume", ask);
    ask();
    return () => {
      here = false;
      void handle.then((listener) => listener.remove());
    };
  }, []);
}
