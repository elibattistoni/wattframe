import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";
import { memoryFileStore } from "../storage/fileStore";
import { ProfileProvider, useProfile } from "./ProfileContext";

/** Shows the profile and starts saves without a sheet in between. */
function Rider() {
  const { profile, saveFtp, saveName } = useProfile();
  return (
    <>
      <p>
        {profile.ftp ?? "no FTP"} · {profile.name ?? "no name"}
      </p>
      <button type="button" onClick={() => void saveFtp(220)}>
        FTP
      </button>
      <button type="button" onClick={() => void saveName("Elisa")}>
        Name
      </button>
    </>
  );
}

test("a save started while another is still running keeps what the first one wrote", async () => {
  const store = memoryFileStore();
  const write = store.write;
  let finishFirst: (() => void) | null = null;
  let writes = 0;
  store.write = (...file) => {
    writes += 1;
    if (writes > 1) return write(...file);
    return new Promise<void>((resolve) => (finishFirst = resolve)).then(() => write(...file));
  };
  render(
    <ProfileProvider store={store} initial={{ ftp: 205, name: null }}>
      <Rider />
    </ProfileProvider>,
  );

  // The FTP is on its way to the phone when the name is saved.
  fireEvent.click(screen.getByRole("button", { name: "FTP" }));
  await waitFor(() => expect(finishFirst).not.toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(screen.getByText("205 · no name")).toBeTruthy();
  expect(writes).toBe(1);

  (finishFirst as unknown as () => void)();

  expect(await screen.findByText("220 · Elisa")).toBeTruthy();
  expect(writes).toBe(2);
  expect(JSON.parse(store.files.get("profile.json") ?? "")).toEqual({
    version: 1,
    ftp: 220,
    name: "Elisa",
  });
});
