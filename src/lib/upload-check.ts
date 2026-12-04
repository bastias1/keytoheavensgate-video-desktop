// Copied from the site's src/lib/upload-check.ts (ADR 0003); `checkFile` takes anything that reads byte ranges,
// so the Desktop App can pass a reader over the asset protocol instead of a whole Blob. The size and length
// limits aren't copied: the site sends them (its ADR 0006).
// The browser upload check (spec seam 3): only Videos Discord can play inline get uploaded (ADR 0002).
import { createFile, MP4BoxBuffer, type Movie } from "mp4box";

/** The site's Upload Limits (`api::Limits`); `maxSeconds` is null while there is no length limit. */
export type UploadLimits = { maxBytes: number; maxSeconds: number | null };

/** Decimal units, like the site's messages: 2000000000 is "2 GB". Rounded down, so "over" it stays true. */
const bytes = (n: number) => (n >= 1e9 ? `${Math.floor(n / 1e8) / 10} GB` : `${Math.floor(n / 1e5) / 10} MB`);

export type UploadCheck = { ok: true; width: number; height: number; duration: number } | { ok: false; reason: string };

export type VideoMetadata = {
  size: number;
  duration: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec?: string;
};

const NOT_MP4 =
  "This isn't an MP4 file. In OBS, set Settings → Output → Recording Format to MP4, or turn an .mkv into an .mp4 with File → Remux Recordings.";

export function checkMetadata(video: VideoMetadata, limits: UploadLimits): UploadCheck {
  const refuse = (reason: string): UploadCheck => ({ ok: false, reason });
  if (video.size > limits.maxBytes)
    return refuse(`This file is over ${bytes(limits.maxBytes)}. Trim the Video or record at a lower bitrate.`);
  if (!video.videoCodec.startsWith("avc1"))
    return refuse(
      `This Video is encoded as ${video.videoCodec.split(".")[0]}, which Discord can't play inline. In OBS, set Settings → Output → Video Encoder to H.264 (x264 or NVENC H.264) and record again.`,
    );
  if (video.audioCodec && !video.audioCodec.startsWith("mp4a"))
    return refuse(`This Video's audio is ${video.audioCodec}, which Discord can't play. In OBS, record with AAC audio.`);
  if (limits.maxSeconds !== null && video.duration > limits.maxSeconds)
    return refuse(`This Video is ${Math.ceil(video.duration)} seconds long. Videos can be at most ${limits.maxSeconds} seconds.`);
  if ([video.width, video.height].some((side) => side < 64 || side > 3840))
    return refuse(`This Video is ${video.width}×${video.height}. Each side must be between 64 and 3840 pixels.`);
  return { ok: true, width: video.width, height: video.height, duration: video.duration };
}

/** A Blob, or anything else that reads byte ranges of a file. */
export type ByteRanges = { size: number; slice(start: number, end: number): Pick<Blob, "arrayBuffer"> };

/** Reads the MP4's header locally, without loading the whole file, and checks it. */
export async function checkFile(file: ByteRanges, limits: UploadLimits): Promise<UploadCheck> {
  const info = await readMovie(file);
  const track = info?.videoTracks[0];
  if (!info || !track?.video) return { ok: false, reason: NOT_MP4 };
  return checkMetadata(
    {
    size: file.size,
    duration: info.duration / info.timescale,
    width: track.video.width,
    height: track.video.height,
    videoCodec: track.codec,
    audioCodec: info.audioTracks[0]?.codec,
    },
    limits,
  );
}

const CHUNK = 1024 * 1024;

async function readMovie(file: ByteRanges): Promise<Movie | null> {
  const mp4 = createFile();
  let movie: Movie | null = null;
  let failed = false;
  mp4.onReady = (info) => (movie = info);
  mp4.onError = () => (failed = true);
  // OBS writes the moov box at the end; appendBuffer returns where it wants to read next, skipping mdat.
  for (let offset = 0; !movie && !failed && offset < file.size; ) {
    const end = Math.min(offset + CHUNK, file.size);
    const next = mp4.appendBuffer(MP4BoxBuffer.fromArrayBuffer(await file.slice(offset, end).arrayBuffer(), offset), end === file.size);
    if (next <= offset) break;
    offset = next;
  }
  mp4.stop();
  return movie;
}
