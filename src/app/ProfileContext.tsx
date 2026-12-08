import { createContext, use, useRef, useState } from "react";
import type { FileStore } from "../storage/fileStore";
import { saveProfile, type Profile } from "../storage/profileFile";

interface ProfileContextValue {
  profile: Profile;
  /** Writes the FTP to the phone, then shows it. Rejects if it could not be written. */
  saveFtp: (ftp: number) => Promise<void>;
  /** The same for the name; null removes it. */
  saveName: (name: string | null) => Promise<void>;
}

const ProfileContext = createContext<ProfileContextValue | null>(null);

interface ProfileProviderProps {
  store: FileStore;
  /** The profile read from the phone before the app is shown. */
  initial: Profile;
  children: React.ReactNode;
}

/** Holds the rider's profile for every view. What is shown is always what is saved. */
export function ProfileProvider({ store, initial, children }: ProfileProviderProps) {
  const [profile, setProfile] = useState(initial);
  // Saves run one after another: each starts from what the one before it wrote.
  const saved = useRef(initial);
  const lastSave = useRef<Promise<unknown>>(Promise.resolve());

  function save(changes: Partial<Profile>): Promise<void> {
    const write = lastSave.current.then(async () => {
      const next = { ...saved.current, ...changes };
      await saveProfile(store, next);
      saved.current = next;
      setProfile(next);
    });
    // A save that failed does not hold up the next one.
    lastSave.current = write.catch(() => undefined);
    return write;
  }

  const value: ProfileContextValue = {
    profile,
    saveFtp: (ftp) => save({ ftp }),
    saveName: (name) => save({ name }),
  };

  return <ProfileContext value={value}>{children}</ProfileContext>;
}

export function useProfile(): ProfileContextValue {
  const value = use(ProfileContext);
  if (!value) throw new Error("useProfile needs a ProfileProvider above it");
  return value;
}
