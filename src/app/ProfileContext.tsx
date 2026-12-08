import { createContext, use, useState } from "react";
import type { FileStore } from "../storage/fileStore";
import { saveProfile, type Profile } from "../storage/profileFile";

interface ProfileContextValue {
  profile: Profile;
  /** Writes the FTP to the phone, then shows it. Rejects if it could not be written. */
  saveFtp: (ftp: number) => Promise<void>;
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

  async function saveFtp(ftp: number) {
    const next = { ...profile, ftp };
    await saveProfile(store, next);
    setProfile(next);
  }

  return <ProfileContext value={{ profile, saveFtp }}>{children}</ProfileContext>;
}

export function useProfile(): ProfileContextValue {
  const value = use(ProfileContext);
  if (!value) throw new Error("useProfile needs a ProfileProvider above it");
  return value;
}
