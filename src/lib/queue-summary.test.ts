import { expect, test } from "vitest";
import { summarize } from "@/lib/queue-summary";

const files = ["C:\\clips\\a.mp4", "C:\\clips\\b.mp4", "C:\\clips\\c.mkv", "C:\\clips\\d.mp4", "C:\\clips\\e.mp4"];

test("the count shows the file being sent now, never 0 of 5", () => {
  expect(summarize(files, [])).toMatchObject({ position: 1, total: 5 });
  expect(summarize(files, [{ step: "done", link: "x" }, { step: "working", label: "Checking the Video…" }])).toMatchObject({
    position: 2,
    total: 5,
  });
});

test("files added mid-queue grow the total, not the position", () => {
  const sending = [{ step: "done", link: "x" }, { step: "working", label: "Checking the Video…" }] as const;
  expect(summarize([...files, "C:\\clips\\f.mp4", "C:\\clips\\g.mp4", "C:\\clips\\h.mp4"], [...sending])).toMatchObject({
    position: 2,
    total: 8,
  });
});

test("the current file shows MB of MB while uploading, otherwise its step", () => {
  const now = (status: Parameters<typeof summarize>[1][number]) => summarize(files, [{ step: "done", link: "x" }, status]).current;
  expect(now(undefined)).toEqual({ name: "b.mp4", line: "Waiting…", progress: 0 });
  expect(now({ step: "working", label: "Checking the Video…" })).toEqual({ name: "b.mp4", line: "Checking the Video…", progress: 0 });
  expect(now({ step: "working", label: "Downloading FFmpeg (only once)…", progress: 0.25 })).toEqual({
    name: "b.mp4",
    line: "Downloading FFmpeg (only once)…",
    progress: 0.25,
  });
  expect(now({ step: "uploading", sent: 48_200_000, size: 75_000_000 })).toEqual({
    name: "b.mp4",
    line: "48 MB of 75 MB",
    progress: 48_200_000 / 75_000_000,
  });
});

test("once every file is done or failed there is no current file", () => {
  expect(summarize(files.slice(0, 2), [{ step: "done", link: "x" }, { step: "failed", message: "No." }])).toMatchObject({
    position: 2,
    total: 2,
    current: undefined,
  });
});

test("failed files are listed by name with their reason", () => {
  const result = summarize(files, [
    { step: "failed", message: "This Video is HEVC." },
    { step: "done", link: "x" },
    { step: "failed", message: "This file is over 400 MB." },
  ]);
  expect(result.position).toBe(4);
  expect(result.failed).toEqual([
    { name: "a.mp4", message: "This Video is HEVC." },
    { name: "c.mkv", message: "This file is over 400 MB." },
  ]);
});
