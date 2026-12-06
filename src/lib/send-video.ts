import { SignInAgain, type Upload } from "@/lib/desktop";
import { fileName, type Status } from "@/lib/queue-summary";
import { checkFile, type ByteRanges, type UploadLimits } from "@/lib/upload-check";

/** What sending one Video needs from the desktop app and browser media pipeline. */
export type SendVideoDesktop = {
  currentUser(): Promise<string | null>;
  remux(path: string, onDownload: (done: number) => void): Promise<string>;
  discardRemux(path: string): Promise<void>;
  fileSize(path: string): Promise<number>;
  uploadLimits(): Promise<UploadLimits>;
  readRanges(path: string, size: number): ByteRanges;
  makeThumbnail(path: string): Promise<Blob>;
  sendVideo(path: string, upload: Upload, thumbnail: Blob, onSent: (bytes: number) => void): Promise<string>;
};

/**
 * Sends one Picked File — checking session, remuxing `.mkv`, verifying against Upload Limits, making a thumbnail,
 * uploading, and discarding any temporary `.mp4` — and returns its Share Link. Rejects with `SignInAgain` when logged out.
 */
export function createVideoSender(desktop: SendVideoDesktop) {
  return async function sendOne(path: string, show: (status: Status) => void): Promise<string> {
    show({ step: "working", label: "Checking who is logged in…" });
    if (!(await desktop.currentUser())) throw new SignInAgain();
    if (!/\.mkv$/i.test(path)) return sendMp4(desktop, path, path, show);

    show({ step: "working", label: "Converting to MP4…" });
    const mp4 = await desktop.remux(path, (done) =>
      show(
        done < 1
          ? { step: "working", label: "Downloading FFmpeg (only once)…", progress: done }
          : { step: "working", label: "Converting to MP4…" },
      ),
    );
    try {
      // The checks run on the remux, so HEVC inside an .mkv is still refused.
      return await sendMp4(desktop, mp4, path, show);
    } finally {
      await desktop.discardRemux(mp4);
    }
  };
}

/** Checks and uploads `mp4`, titled after `original` (the Picked File). */
async function sendMp4(desktop: SendVideoDesktop, mp4: string, original: string, show: (status: Status) => void): Promise<string> {
  show({ step: "working", label: "Checking the Video…" });
  const size = await desktop.fileSize(mp4);
  const check = await checkFile(desktop.readRanges(mp4, size), await desktop.uploadLimits());
  if (!check.ok) throw new Error(check.reason);
  const thumbnail = await desktop.makeThumbnail(mp4);

  const upload: Upload = {
    title: titleFrom(original),
    size,
    width: check.width,
    height: check.height,
    duration: check.duration,
  };
  show({ step: "uploading", sent: 0, size });
  return desktop.sendVideo(mp4, upload, thumbnail, (sent) =>
    show(sent < size ? { step: "uploading", sent, size } : { step: "working", label: "Finishing…", progress: 1 }),
  );
}

/** Derives a Video title from the picked file's name, cut to 100 UTF-16 units without splitting a surrogate pair. */
function titleFrom(path: string): string {
  const name = fileName(path);
  const stem = name.replace(/\.[^.]+$/, "");
  return (stem || name).slice(0, 100).replace(/[\uD800-\uDBFF]$/, "");
}
