import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Status } from "@/lib/queue-summary";
import { SignInAgain } from "@/lib/desktop";
import { createSendQueue } from "@/lib/send-queue";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A desktop whose sends finish when the test says so; `latest` is what reading the files again returns. */
function fakeDesktop(latest: string[] = []) {
  const sends: { path: string; show: (s: Status) => void; resolve: (link: string) => void; reject: (e: unknown) => void }[] = [];
  const desktop = {
    sendOne: vi.fn(
      (path: string, show: (s: Status) => void) =>
        new Promise<string>((resolve, reject) => sends.push({ path, show, resolve, reject })),
    ),
    copyShareLinks: vi.fn(async (_links: string[]) => {}),
    filesToSend: vi.fn(async () => latest),
    close: vi.fn(async () => {}),
  };
  const queue = createSendQueue(desktop);
  return { desktop, queue, sends };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

test("sends one file at a time, in order", async () => {
  const { queue, sends } = fakeDesktop();
  queue.setFiles(["a.mp4", "b.mp4"]);
  expect(sends.map((s) => s.path)).toEqual(["a.mp4"]);
  sends[0].resolve("https://site/v/a");
  await flush();
  expect(sends.map((s) => s.path)).toEqual(["a.mp4", "b.mp4"]);
  expect(queue.view().position).toBe(2);
});

test("a progress message that arrives after the send resolves doesn't undo it", async () => {
  const { queue, sends } = fakeDesktop();
  queue.setFiles(["a.mp4", "b.mp4"]);
  sends[0].resolve("https://site/v/a");
  await flush();
  sends[0].show({ step: "uploading", sent: 1, size: 2 });
  expect(queue.view().position).toBe(2);
});

test("the same or a shorter list (StrictMode or an out-of-order read) never shrinks the queue or sends twice", () => {
  const { queue, desktop } = fakeDesktop();
  queue.setFiles(["a.mp4", "b.mp4"]);
  queue.setFiles(["a.mp4", "b.mp4"]);
  queue.setFiles(["a.mp4"]);
  expect(desktop.sendOne).toHaveBeenCalledTimes(1);
  expect(queue.view().total).toBe(2);
});

test("an ended session pauses for a log-in, then sends the same file again", async () => {
  const { queue, sends } = fakeDesktop();
  queue.setFiles(["a.mp4"]);
  sends[0].reject(new SignInAgain());
  await flush();
  expect(queue.view()).toMatchObject({ signIn: true, failed: [], current: { name: "a.mp4", line: "Waiting…" } });
  await vi.advanceTimersByTimeAsync(5000);
  expect(sends).toHaveLength(1);

  queue.resume();
  expect(sends.map((s) => s.path)).toEqual(["a.mp4", "a.mp4"]);
});

test("once every file is sent and the list is quiet for a second, copies the links and closes without shrinking early", async () => {
  const { queue, sends, desktop } = fakeDesktop(["a.mp4", "b.mp4"]);
  queue.setFiles(["a.mp4", "b.mp4"]);
  sends[0].resolve("https://site/v/a");
  await flush();
  sends[1].resolve("https://site/v/b");
  await vi.advanceTimersByTimeAsync(999);
  expect(desktop.copyShareLinks).not.toHaveBeenCalled();
  expect(queue.view().current).toEqual({ name: "b.mp4", line: "Finishing…", progress: 1 });

  await vi.advanceTimersByTimeAsync(1);
  expect(desktop.copyShareLinks).toHaveBeenCalledWith(["https://site/v/a", "https://site/v/b"]);
  expect(desktop.close).toHaveBeenCalled();
});

test("a failed file is listed, the others' links copied, and the window stays open without re-reading files", async () => {
  const { queue, sends, desktop } = fakeDesktop(["a.mp4", "b.mp4"]);
  queue.setFiles(["a.mp4", "b.mp4"]);
  sends[0].reject(new Error("This Video is HEVC."));
  await flush();
  sends[1].resolve("https://site/v/b");
  await vi.advanceTimersByTimeAsync(1000);
  expect(queue.view().current).toBeUndefined();
  expect(queue.view().failed).toEqual([{ name: "a.mp4", message: "This Video is HEVC." }]);
  expect(desktop.copyShareLinks).toHaveBeenCalledWith(["https://site/v/b"]);
  expect(desktop.filesToSend).not.toHaveBeenCalled();
  expect(desktop.close).not.toHaveBeenCalled();
});

test("a file added during the quiet wait is sent before anything is copied", async () => {
  const { queue, sends, desktop } = fakeDesktop(["a.mp4", "b.mp4"]);
  queue.setFiles(["a.mp4"]);
  sends[0].resolve("https://site/v/a");
  await vi.advanceTimersByTimeAsync(500);
  queue.setFiles(["a.mp4", "b.mp4"]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(desktop.copyShareLinks).not.toHaveBeenCalled();
  expect(sends.map((s) => s.path)).toEqual(["a.mp4", "b.mp4"]);
});

test("a file added while the links are copied keeps the window open and starts sending it", async () => {
  const { queue, sends, desktop } = fakeDesktop(["a.mp4", "b.mp4"]);
  queue.setFiles(["a.mp4"]);
  sends[0].resolve("https://site/v/a");
  await vi.advanceTimersByTimeAsync(1000);
  expect(desktop.copyShareLinks).toHaveBeenCalledWith(["https://site/v/a"]);
  expect(desktop.close).not.toHaveBeenCalled();
  expect(sends.map((s) => s.path)).toEqual(["a.mp4", "b.mp4"]);
});

test("a copy that fails exits the settled view, shows the error, and clears once another file arrives", async () => {
  const { queue, sends, desktop } = fakeDesktop(["a.mp4"]);
  desktop.copyShareLinks.mockRejectedValueOnce(new Error("Couldn't copy the Share Links."));
  queue.setFiles(["a.mp4"]);
  sends[0].resolve("https://site/v/a");
  await vi.advanceTimersByTimeAsync(1000);
  expect(queue.view().current).toBeUndefined();
  expect(queue.view().copyError).toBe("Couldn't copy the Share Links.");
  expect(desktop.close).not.toHaveBeenCalled();

  queue.setFiles(["a.mp4", "b.mp4"]);
  expect(queue.view().copyError).toBeNull();
});
