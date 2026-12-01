/// <reference types="node" />
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { checkFile, checkMetadata, MAX_VIDEO_BYTES } from "@/lib/upload-check";

const fixture = (name: string) => new Blob([readFileSync(`test/fixtures/${name}`)]);
const clip = { size: 20_000_000, duration: 20, width: 1920, height: 1080, videoCodec: "avc1.64002a", audioCodec: "mp4a.40.2" };

test("an H.264/AAC MP4 is accepted with its size and length", async () => {
  const result = await checkFile(fixture("h264-aac.mp4"));
  expect(result).toMatchObject({ ok: true, width: 320, height: 180 });
  expect(result.ok && result.duration).toBeCloseTo(1.5, 1);
});

test("an HEVC MP4 is refused with the OBS fix", async () => {
  expect(await checkFile(fixture("hevc.mp4"))).toEqual({ ok: false, reason: expect.stringMatching(/H\.264.*OBS|OBS.*H\.264/) });
});

test("a file that isn't an MP4 is refused with the remux hint", async () => {
  expect(await checkFile(new Blob(["not a video at all"]))).toEqual({ ok: false, reason: expect.stringMatching(/Remux/) });
});

test("a Video with no audio is accepted, but non-AAC audio is refused", () => {
  expect(checkMetadata({ ...clip, audioCodec: undefined }).ok).toBe(true);
  expect(checkMetadata({ ...clip, audioCodec: "Opus" })).toEqual({ ok: false, reason: expect.stringMatching(/AAC/) });
});

test("a Video over 90 seconds is refused", () => {
  expect(checkMetadata({ ...clip, duration: 90 }).ok).toBe(true);
  expect(checkMetadata({ ...clip, duration: 90.5 })).toEqual({ ok: false, reason: expect.stringMatching(/90 seconds/) });
});

test("a file over the size cap is refused", () => {
  expect(checkMetadata({ ...clip, size: MAX_VIDEO_BYTES }).ok).toBe(true);
  expect(checkMetadata({ ...clip, size: MAX_VIDEO_BYTES + 1 })).toEqual({ ok: false, reason: expect.stringMatching(/400 MB/) });
});

test("each side must be between 64 and 3840 pixels", () => {
  expect(checkMetadata({ ...clip, width: 3840, height: 64 }).ok).toBe(true);
  expect(checkMetadata({ ...clip, width: 3841 }).ok).toBe(false);
  expect(checkMetadata({ ...clip, height: 63 })).toEqual({ ok: false, reason: expect.stringMatching(/64.*3840/) });
});
