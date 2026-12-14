import { useCallback, useEffect, useState } from "react";
import { alerts, type NotificationState } from "../../platform/alertSound";

/**
 * What Android allows for the ride's notifications, read when the view opens and again each
 * time the app comes back to the front: the rider may have changed it in Android's settings.
 * Null until read, and when Android could not say. `refresh` reads it again now.
 */
export function useNotifications(): {
  notifications: NotificationState | null;
  refresh: () => void;
} {
  const [state, setState] = useState<NotificationState | null>(null);

  const read = useCallback(() => {
    alerts.getNotifications().then(setState, () => setState(null));
  }, []);

  useEffect(() => {
    read();
    const again = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [read]);

  return { notifications: state, refresh: read };
}
