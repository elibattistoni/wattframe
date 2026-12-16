import { useState } from "react";
import type { RecordedRide } from "../../platform/engine";
import { exportRide, type ExportDestination } from "../../platform/exportRide";
import { OptionRow } from "../../ui/OptionRow";
import { Sheet } from "../../ui/Sheet";
import { ExportIcon, ImportIcon } from "../../ui/icons";
import styles from "./WorkoutSheets.module.css";

interface ExportRideSheetProps {
  ride: RecordedRide;
  /** The file was written where the rider chose. The sheet closes too. */
  onSaved: () => void;
  onClose: () => void;
}

export function ExportRideSheet({ ride, onSaved, onClose }: ExportRideSheetProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function choose(destination: ExportDestination) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      // Backed out of the file picker: the sheet stays, for another choice.
      if (!(await exportRide(ride, destination))) return;
      if (destination === "save") onSaved();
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
      subtitle="Includes your recorded power, cadence and heart rate. Speed and distance are estimated from power."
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
