/// <reference types="node" />
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { checkFile, checkMetadata as checkWith, type UploadLimits, type VideoMetadata } from "@/lib/upload-check";

const fixture = (name: string) => new Blob([readFileSync(`test/fixtures/${name}`)]);
const clip = { size: 20_000_000, duration: 20, width: 1920, height: 1080, videoCodec: "avc1.64002a", audioCodec: "mp4a.40.2" };
/** What the site sends today. */
const site: UploadLimits = { maxBytes: 2_000_000_000, maxSeconds: null };
const checkMetadata = (video: VideoMetadata, limits = site) => checkWith(video, limits);

test("an H.264/AAC MP4 is accepted with its size and length", async () => {
  const result = await checkFile(fixture("h264-aac.mp4"), site);
  expect(result).toMatchObject({ ok: true, width: 320, height: 180 });
  expect(result.ok && result.duration).toBeCloseTo(1.5, 1);
});

test("an HEVC MP4 is refused with the OBS fix", async () => {
  expect(await checkFile(fixture("hevc.mp4"), site)).toEqual({ ok: false, reason: expect.stringMatching(/H\.264.*OBS|OBS.*H\.264/) });
});

test("a file that isn't an MP4 is refused with the remux hint", async () => {
  expect(await checkFile(new Blob(["not a video at all"]), site)).toEqual({ ok: false, reason: expect.stringMatching(/Remux/) });
});

test("a Video with no audio is accepted, but non-AAC audio is refused", () => {
  expect(checkMetadata({ ...clip, audioCodec: undefined }).ok).toBe(true);
  expect(checkMetadata({ ...clip, audioCodec: "Opus" })).toEqual({ ok: false, reason: expect.stringMatching(/AAC/) });
});

test("any length is accepted while the site sets no length limit", () => {
  expect(checkMetadata({ ...clip, duration: 3600 }).ok).toBe(true);
});

test("a Video over the site's length limit is refused", () => {
  const limits = { ...site, maxSeconds: 90 };
  expect(checkMetadata({ ...clip, duration: 90 }, limits).ok).toBe(true);
  expect(checkMetadata({ ...clip, duration: 90.5 }, limits)).toEqual({ ok: false, reason: expect.stringMatching(/at most 90 seconds/) });
});

test("a file over the site's size limit is refused, in decimal units", () => {
  expect(checkMetadata({ ...clip, size: 2_000_000_000 }).ok).toBe(true);
  expect(checkMetadata({ ...clip, size: 2_000_000_001 })).toEqual({ ok: false, reason: expect.stringMatching(/over 2 GB\./) });
  expect(checkMetadata({ ...clip, size: 400_000_001 }, { ...site, maxBytes: 400_000_000 })).toEqual({
    ok: false,
    reason: expect.stringMatching(/over 400 MB\./),
  });
});

test("an uneven size limit is rounded down, so the file really is over it", () => {
  const over = (maxBytes: number) => checkMetadata({ ...clip, size: maxBytes + 1 }, { ...site, maxBytes });
  expect(over(2_160_000_000)).toMatchObject({ reason: expect.stringMatching(/over 2\.1 GB\./) });
  expect(over(999_960_000)).toMatchObject({ reason: expect.stringMatching(/over 999\.9 MB\./) });
});

test("each side must be between 64 and 3840 pixels", () => {
  expect(checkMetadata({ ...clip, width: 3840, height: 64 }).ok).toBe(true);
  expect(checkMetadata({ ...clip, width: 3841 }).ok).toBe(false);
  expect(checkMetadata({ ...clip, height: 63 })).toEqual({ ok: false, reason: expect.stringMatching(/64.*3840/) });
});
