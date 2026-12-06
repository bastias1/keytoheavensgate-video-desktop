import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { afterEach, expect, test, vi } from "vitest";
import { openYourVideos, readRanges, SignInAgain, watchPickedFiles } from "@/lib/desktop";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((path: string) => `http://asset.localhost/${encodeURIComponent(path)}`),
  Channel: class {},
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("an ended session rejects with SignInAgain", async () => {
  vi.mocked(invoke).mockRejectedValueOnce("Sign in again.");
  await expect(openYourVideos()).rejects.toBeInstanceOf(SignInAgain);
});

test("any other refusal rejects with an Error carrying the command's message", async () => {
  vi.mocked(invoke).mockRejectedValueOnce("Couldn't open your browser.");
  const refusal = openYourVideos().catch((e: unknown) => e);
  expect(await refusal).toEqual(new Error("Couldn't open your browser."));
  expect(await refusal).not.toBeInstanceOf(SignInAgain);
});

test("readRanges stitches multiple HTTP 206 chunks into one slice", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 206 }))
    .mockResolvedValueOnce(new Response(new Uint8Array([4, 5]), { status: 206 }));
  vi.stubGlobal("fetch", fetchMock);

  const ranges = readRanges("C:\\clips\\a.mp4", 10);
  const buf = await ranges.slice(2, 7).arrayBuffer();

  expect(vi.mocked(convertFileSrc)).toHaveBeenCalledWith("C:\\clips\\a.mp4");
  expect(Array.from(new Uint8Array(buf))).toEqual([1, 2, 3, 4, 5]);
  expect(fetchMock).toHaveBeenNthCalledWith(1, "http://asset.localhost/C%3A%5Cclips%5Ca.mp4", { headers: { Range: "bytes=2-6" } });
  expect(fetchMock).toHaveBeenNthCalledWith(2, "http://asset.localhost/C%3A%5Cclips%5Ca.mp4", { headers: { Range: "bytes=5-6" } });
});

test("readRanges refuses a 200 response so the whole file isn't loaded into memory", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(new Uint8Array([1, 2]), { status: 200 })));

  await expect(readRanges("C:\\clips\\a.mp4", 10).slice(0, 2).arrayBuffer()).rejects.toThrow("Couldn't read the Video (HTTP 200).");
});

test("readRanges refuses an empty 206 part instead of looping forever", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(new Uint8Array([]), { status: 206 })));

  await expect(readRanges("C:\\clips\\a.mp4", 10).slice(0, 2).arrayBuffer()).rejects.toThrow("Couldn't read the Video.");
});

test("watchPickedFiles delivers the initial list and ignores stale shorter snapshots", async () => {
  let emit!: (payload: string[]) => void;
  const unlisten = vi.fn();
  vi.mocked(listen).mockImplementationOnce(async (_event, handler) => {
    emit = (payload) => handler({ payload } as never);
    return unlisten;
  });
  let resolveInitial!: (files: string[]) => void;
  vi.mocked(invoke).mockImplementationOnce(() => new Promise<string[]>((r) => (resolveInitial = r)));

  const seen: string[][] = [];
  const errors: string[] = [];
  const stop = watchPickedFiles(
    (files) => seen.push(files),
    (message) => errors.push(message),
  );

  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("files_to_send", undefined));
  // Event arrives with 2 files before the initial filesToSend() resolves with only 1.
  emit(["a.mp4", "b.mp4"]);
  resolveInitial(["a.mp4"]);
  await Promise.resolve();
  await Promise.resolve();
  // A newer longer event still comes through.
  emit(["a.mp4", "b.mp4", "c.mp4"]);

  expect(seen).toEqual([["a.mp4", "b.mp4"], ["a.mp4", "b.mp4", "c.mp4"]]);
  expect(errors).toEqual([]);

  stop();
  await Promise.resolve();
  expect(unlisten).toHaveBeenCalledTimes(1);
});

test("watchPickedFiles delivers an empty initial list for the Account Window", async () => {
  vi.mocked(listen).mockResolvedValueOnce(() => {});
  vi.mocked(invoke).mockResolvedValueOnce([]);

  const seen: string[][] = [];
  const stop = watchPickedFiles(
    (files) => seen.push(files),
    () => {},
  );

  await vi.waitFor(() => expect(seen).toEqual([[]]));
  stop();
});
