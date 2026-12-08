import { beforeEach, expect, test, vi } from "vitest";

const plugin = vi.hoisted(() => ({ readFile: vi.fn() }));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Data: "DATA" },
  Encoding: { UTF8: "utf8" },
  Filesystem: plugin,
}));

const { capacitorDisk } = await import("./fileStore");

beforeEach(() => plugin.readFile.mockReset());

test("a file is read as text from the app's private folder", async () => {
  plugin.readFile.mockResolvedValue({ data: "205" });

  expect(await capacitorDisk().read("profile.json")).toBe("205");
  expect(plugin.readFile).toHaveBeenCalledWith({
    path: "profile.json",
    directory: "DATA",
    encoding: "utf8",
  });
});

test("only the plugin's own 'does not exist' counts as no file", async () => {
  // Android
  plugin.readFile.mockRejectedValueOnce(
    Object.assign(new Error("'readFile' failed because file does not exist."), {
      code: "OS-PLUG-FILE-0008",
    }),
  );
  expect(await capacitorDisk().read("profile.json")).toBeNull();

  // Browser
  plugin.readFile.mockRejectedValueOnce(new Error("File does not exist."));
  expect(await capacitorDisk().read("profile.json")).toBeNull();
});

test("any other failure is an error, not a missing file", async () => {
  plugin.readFile.mockRejectedValueOnce(
    Object.assign(new Error("'readFile' failed."), { code: "OS-PLUG-FILE-0013" }),
  );
  await expect(capacitorDisk().read("profile.json")).rejects.toThrow("'readFile' failed.");

  plugin.readFile.mockRejectedValueOnce(new Error("blocked"));
  await expect(capacitorDisk().read("profile.json")).rejects.toThrow("blocked");

  plugin.readFile.mockResolvedValueOnce({ data: new Blob(["205"]) });
  await expect(capacitorDisk().read("profile.json")).rejects.toThrow("not read as text");
});
