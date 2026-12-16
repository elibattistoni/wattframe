import { useState } from "react";
import type { RecordedRide } from "../../platform/engine";
import { exportRide, type ExportDestination } from "../../platform/exportRide";
import { OptionRow } from "../../ui/OptionRow";
import { Sheet } from "../../ui/Sheet";
import { ExportIcon, ImportIcon } from "../../ui/icons";
import styles from "./WorkoutSheets.module.css";

export function ExportRideSheet({ ride, onClose }: { ride: RecordedRide; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function choose(destination: ExportDestination) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await exportRide(ride, destination);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The file could not be exported.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      title="Export FIT file"
      subtitle="Includes your recorded power, cadence and heart rate."
      onClose={onClose}
      closeButton
      busy={busy}
    >
      <div className={styles.options}>
        <OptionRow
          title="Save to files"
          detail="Choose a folder for the FIT file"
          icon={<ImportIcon size={22} />}
          onClick={() => void choose("save")}
          disabled={busy}
        />
        <OptionRow
          title="Share"
          detail="Choose an app to receive the FIT file"
          icon={<ExportIcon size={22} />}
          onClick={() => void choose("share")}
          disabled={busy}
        />
      </div>
      {error && (
        <p role="alert" className={styles.problem}>
          {error}
        </p>
      )}
    </Sheet>
  );
}
