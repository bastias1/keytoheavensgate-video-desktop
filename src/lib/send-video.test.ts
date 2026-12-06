/// <reference types="node" />
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { SignInAgain } from "@/lib/desktop";
import type { Status } from "@/lib/queue-summary";
import { createVideoSender, type SendVideoDesktop } from "@/lib/send-video";
import type { UploadLimits } from "@/lib/upload-check";

const h264 = new Blob([readFileSync("test/fixtures/h264-aac.mp4")]);
const hevc = new Blob([readFileSync("test/fixtures/hevc.mp4")]);
const thumb = new Blob(["jpeg"], { type: "image/jpeg" });
const defaultLimits: UploadLimits = { maxBytes: 2_000_000_000, maxSeconds: null };

function fakeDesktop(files: Record<string, Blob>, overrides: Partial<SendVideoDesktop> = {}) {
  const statuses: Status[] = [];
  const desktop: SendVideoDesktop = {
    currentUser: vi.fn(async () => "ayrton"),
    remux: vi.fn(async (path, onDownload) => {
      onDownload(0.5);
      onDownload(1);
      return `${path}.tmp.mp4`;
    }),
    discardRemux: vi.fn(async () => {}),
    fileSize: vi.fn(async (path) => files[path].size),
    uploadLimits: vi.fn(async () => defaultLimits),
    readRanges: vi.fn((path) => files[path]),
    makeThumbnail: vi.fn(async () => thumb),
    sendVideo: vi.fn(async (_path, upload, _thumbnail, onSent) => {
      onSent(Math.floor(upload.size / 2));
      onSent(upload.size);
      return "https://site/v/1";
    }),
    ...overrides,
  };
  const sendOne = createVideoSender(desktop);
  return { desktop, sendOne, statuses, show: (s: Status) => statuses.push(s) };
}

test("sends an H.264 MP4 with its metadata, thumbnail, and progress", async () => {
  const { desktop, sendOne, statuses, show } = fakeDesktop({ "C:\\clips\\Ace clutch.mp4": h264 });

  const link = await sendOne("C:\\clips\\Ace clutch.mp4", show);

  expect(link).toBe("https://site/v/1");
  expect(desktop.remux).not.toHaveBeenCalled();
  expect(desktop.discardRemux).not.toHaveBeenCalled();
  expect(desktop.sendVideo).toHaveBeenCalledWith(
    "C:\\clips\\Ace clutch.mp4",
    expect.objectContaining({ title: "Ace clutch", size: h264.size, width: 320, height: 180 }),
    thumb,
    expect.any(Function),
  );
  expect(statuses).toEqual([
    { step: "working", label: "Checking who is logged in…" },
    { step: "working", label: "Checking the Video…" },
    { step: "uploading", sent: 0, size: h264.size },
    { step: "uploading", sent: Math.floor(h264.size / 2), size: h264.size },
    { step: "working", label: "Finishing…", progress: 1 },
  ]);
});

test("stops with SignInAgain before remuxing or checking when logged out", async () => {
  const { desktop, sendOne, show } = fakeDesktop(
    { "C:\\clips\\clip.mkv": h264 },
    { currentUser: vi.fn(async () => null) },
  );

  await expect(sendOne("C:\\clips\\clip.mkv", show)).rejects.toBeInstanceOf(SignInAgain);
  expect(desktop.remux).not.toHaveBeenCalled();
  expect(desktop.fileSize).not.toHaveBeenCalled();
});

test("remuxes an .mkv, titles it after the picked file, reports FFmpeg download progress, and discards the temp .mp4", async () => {
  const mkv = "C:\\clips\\Play of the game.MKV";
  const tmp = `${mkv}.tmp.mp4`;
  const { desktop, sendOne, statuses, show } = fakeDesktop({ [tmp]: h264 });

  const link = await sendOne(mkv, show);

  expect(link).toBe("https://site/v/1");
  expect(desktop.remux).toHaveBeenCalledWith(mkv, expect.any(Function));
  expect(desktop.makeThumbnail).toHaveBeenCalledWith(tmp);
  expect(desktop.sendVideo).toHaveBeenCalledWith(
    tmp,
    expect.objectContaining({ title: "Play of the game" }),
    thumb,
    expect.any(Function),
  );
  expect(desktop.discardRemux).toHaveBeenCalledWith(tmp);
  expect(statuses).toContainEqual({ step: "working", label: "Downloading FFmpeg (only once)…", progress: 0.5 });
  expect(statuses).toContainEqual({ step: "working", label: "Converting to MP4…" });
});

test("discards the temporary .mp4 when the remuxed Video fails the codec check", async () => {
  const mkv = "C:\\clips\\hevc.mkv";
  const tmp = `${mkv}.tmp.mp4`;
  const { desktop, sendOne, show } = fakeDesktop({ [tmp]: hevc });

  await expect(sendOne(mkv, show)).rejects.toThrow(/H\.264/);
  expect(desktop.makeThumbnail).not.toHaveBeenCalled();
  expect(desktop.sendVideo).not.toHaveBeenCalled();
  expect(desktop.discardRemux).toHaveBeenCalledWith(tmp);
});

test("discards the temporary .mp4 when uploading fails with SignInAgain", async () => {
  const mkv = "C:\\clips\\clip.mkv";
  const tmp = `${mkv}.tmp.mp4`;
  const { desktop, sendOne, show } = fakeDesktop(
    { [tmp]: h264 },
    { sendVideo: vi.fn(async () => { throw new SignInAgain(); }) },
  );

  await expect(sendOne(mkv, show)).rejects.toBeInstanceOf(SignInAgain);
  expect(desktop.discardRemux).toHaveBeenCalledWith(tmp);
});

test("refuses a Video that exceeds the site's Upload Limits without making a thumbnail", async () => {
  const { desktop, sendOne, show } = fakeDesktop(
    { "C:\\clips\\long.mp4": h264 },
    { uploadLimits: vi.fn(async () => ({ maxBytes: 2_000_000_000, maxSeconds: 1 })) },
  );

  await expect(sendOne("C:\\clips\\long.mp4", show)).rejects.toThrow(/at most 1 seconds/);
  expect(desktop.makeThumbnail).not.toHaveBeenCalled();
  expect(desktop.sendVideo).not.toHaveBeenCalled();
});

test("trims long titles to 100 UTF-16 units without splitting a surrogate pair, and keeps dotfile names non-empty", async () => {
  const emojiName = `${"a".repeat(99)}🎉.mp4`;
  const first = fakeDesktop({ [`C:\\clips\\${emojiName}`]: h264 });
  await first.sendOne(`C:\\clips\\${emojiName}`, first.show);
  expect(first.desktop.sendVideo).toHaveBeenCalledWith(
    `C:\\clips\\${emojiName}`,
    expect.objectContaining({ title: "a".repeat(99) }),
    thumb,
    expect.any(Function),
  );

  const dotfile = fakeDesktop({ "C:\\clips\\.mp4": h264 });
  await dotfile.sendOne("C:\\clips\\.mp4", dotfile.show);
  expect(dotfile.desktop.sendVideo).toHaveBeenCalledWith(
    "C:\\clips\\.mp4",
    expect.objectContaining({ title: ".mp4" }),
    thumb,
    expect.any(Function),
  );
});
