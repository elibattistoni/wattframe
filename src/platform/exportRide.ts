import { registerPlugin } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import type { RecordedRide } from "./engine";
import { encodeRideFit } from "../domain/rideFit";

export type ExportDestination = "save" | "share";
interface FitFiles {
  open(options: {
    filename: string;
    folder: string;
    destination: ExportDestination;
  }): Promise<{ done: boolean }>;
}
const fitFiles = registerPlugin<FitFiles>("WattFrameFit");

/** False if the rider backed out of Android's file picker: nothing was saved. */
export async function exportRide(
  ride: RecordedRide,
  destination: ExportDestination,
): Promise<boolean> {
  let bytes: Uint8Array;
  try {
    bytes = encodeRideFit(ride);
  } catch {
    throw new Error("This recording is incomplete or contains values that cannot be exported.");
  }

  const filename = `WattFrame-${ride.id}.fit`;
  const folder = crypto.randomUUID();
  const directory = Directory.Cache;
  const path = `fit-exports/${folder}/${filename}`;
  // Bound the argument count even for rides lasting several hours.
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  let shared = false;
  try {
    await Filesystem.writeFile({ directory, path, data: btoa(binary), recursive: true });
    const { done } = await fitFiles.open({ filename, folder, destination });
    shared = destination === "share";
    return done;
  } catch {
    throw new Error(
      destination === "save"
        ? "The file could not be saved. Try another location."
        : "The file could not be shared. Try saving it to files.",
    );
  } finally {
    // A receiving app may read after the chooser closes. Android can reclaim its cached copy.
    if (!shared)
      await Filesystem.rmdir({ directory, path: `fit-exports/${folder}`, recursive: true }).catch(
        () => {},
      );
  }
}
