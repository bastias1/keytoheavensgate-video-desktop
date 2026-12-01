import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { Progress } from "@/components/ui/progress";
import { checkFile, type ByteRanges } from "@/lib/upload-check";
import { SignInForm } from "./SignInForm";

/** `api::SIGN_IN_AGAIN` in Rust: the error for an ended (or missing) session. */
const SIGN_IN_AGAIN = "Sign in again.";

/** A file's state; `undefined` while it waits its turn. */
type Status =
  | { step: "working"; label: string; progress?: number }
  | { step: "done"; link: string }
  | { step: "failed"; message: string };

/**
 * The window "Send to Heavensgate" opens: sends the files one at a time, then copies every Share Link
 * once the list has been quiet for about 1 s, and closes if none failed.
 */
export function Send({ files }: { files: string[] }) {
  const [statuses, setStatuses] = useState<(Status | undefined)[]>([]);
  const [signIn, setSignIn] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  // A ref, not state: StrictMode's second effect run must see it at once.
  const busy = useRef(false);

  useEffect(() => {
    const next = files.findIndex((_, i) => !statuses[i]);
    if (busy.current || signIn || next === -1) return;
    busy.current = true;
    let settled = false;
    const set = (status: Status | undefined) =>
      setStatuses((prev) => {
        const copy = [...prev];
        copy[next] = status;
        return copy;
      });
    const finish = (status: Status | undefined) => {
      settled = true;
      busy.current = false;
      set(status);
    };
    // A progress message can arrive after send_video resolves; it mustn't undo the result.
    sendOne(files[next], (status) => settled || set(status)).then(
      (link) => finish({ step: "done", link }),
      (e: unknown) => {
        if (e === SIGN_IN_AGAIN) {
          setSignIn(true);
          // Back to waiting: it's sent again after logging in.
          return finish(undefined);
        }
        // Commands reject with their message string; the checks and the thumbnail throw Errors.
        finish({ step: "failed", message: e instanceof Error ? e.message : String(e) });
      },
    );
  }, [files, statuses, signIn]);

  const finished = statuses.filter((s) => s?.step === "done" || s?.step === "failed").length === files.length;
  useEffect(() => {
    if (!finished) return;
    // A new file (another launch) changes `files` and restarts the wait.
    const timer = setTimeout(async () => {
      const links = statuses.flatMap((s) => (s?.step === "done" ? [s.link] : []));
      try {
        if (links.length > 0) await invoke("copy_share_links", { links });
        // Stay open if another launch added a file while the links were being copied.
        const latest = await invoke<string[]>("files_to_send");
        if (links.length === files.length && latest.length === files.length) await getCurrentWindow().close();
      } catch (e) {
        setCopyError(String(e));
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [finished, files, statuses]);

  if (signIn)
    return (
      <SignInForm
        initialError={files.length > 1 ? "Log in to send your Videos." : "Log in to send your Video."}
        onSignedIn={() => setSignIn(false)}
      />
    );

  return (
    <div className="glass flex max-h-80 flex-col gap-4 overflow-y-auto rounded-3xl p-6">
      <ul className="flex flex-col gap-4">
        {files.map((path, i) => (
          <FileRow key={i} path={path} status={statuses[i]} />
        ))}
      </ul>
      {copyError && (
        <p role="alert" className="text-sm text-destructive">
          {copyError}
        </p>
      )}
    </div>
  );
}

function FileRow({ path, status }: { path: string; status: Status | undefined }) {
  return (
    <li className="flex flex-col gap-2">
      <p className="truncate font-medium" title={path}>
        {fileName(path)}
      </p>
      {!status && <span className="text-sm text-muted-foreground">Waiting…</span>}
      {status?.step === "working" && (
        <div className="flex flex-col gap-2" aria-live="polite">
          <span className="text-sm text-muted-foreground">
            {status.label}
            {status.progress !== undefined && ` ${Math.round(status.progress * 100)}%`}
          </span>
          {status.progress !== undefined && <Progress value={status.progress * 100} aria-label="Upload progress" />}
        </div>
      )}
      {status?.step === "done" && <span className="truncate text-sm text-muted-foreground">{status.link}</span>}
      {status?.step === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          {status.message}
        </p>
      )}
    </li>
  );
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Checks one file, uploads it with its thumbnail and returns its Share Link; throws `SIGN_IN_AGAIN` when logged out. */
async function sendOne(path: string, show: (status: Status) => void): Promise<string> {
  show({ step: "working", label: "Checking who is logged in…" });
  if (!(await invoke<string | null>("current_user"))) throw SIGN_IN_AGAIN;
  if (!/\.mkv$/i.test(path)) return sendMp4(path, path, show);

  show({ step: "working", label: "Converting to MP4…" });
  const download = new Channel<number>();
  download.onmessage = (done) =>
    show(done < 1 ? { step: "working", label: "Downloading FFmpeg (only once)…", progress: done } : { step: "working", label: "Converting to MP4…" });
  const mp4 = await invoke<string>("remux", { path, progress: download });
  try {
    // The checks run on the remux, so HEVC inside an .mkv is still refused.
    return await sendMp4(mp4, path, show);
  } finally {
    await invoke("discard_remux", { path: mp4 });
  }
}

/** Checks and uploads `mp4`, titled after `original` (the file the User picked). */
async function sendMp4(mp4: string, original: string, show: (status: Status) => void): Promise<string> {
  show({ step: "working", label: "Checking the Video…" });
  const size = await invoke<number>("file_size", { path: mp4 });
  const url = convertFileSrc(mp4);
  const check = await checkFile(assetRanges(url, size));
  if (!check.ok) throw new Error(check.reason);
  const thumbnail = await makeThumbnail(url);

  // Cut to 100 UTF-16 units like the site counts, without leaving half an emoji.
  const title = fileName(original).replace(/\.[^.]+$/, "").slice(0, 100).replace(/[\uD800-\uDBFF]$/, "");
  const upload = { title, size, width: check.width, height: check.height, duration: check.duration };
  const progress = new Channel<number>();
  progress.onmessage = (bytes) =>
    show(bytes < size ? { step: "working", label: "Uploading…", progress: bytes / size } : { step: "working", label: "Finishing…", progress: 1 });
  show({ step: "working", label: "Uploading…", progress: 0 });
  return invoke<string>("send_video", {
    path: mp4,
    upload,
    // Plain numbers: a Uint8Array would reach Rust as an object, not a Vec<u8>.
    thumbnail: Array.from(new Uint8Array(await thumbnail.arrayBuffer())),
    progress,
  });
}

/** Reads byte ranges of the file through the asset protocol, so a 400 MB Video is never loaded whole. */
function assetRanges(url: string, size: number): ByteRanges {
  return {
    size,
    slice: (start, end) => ({
      arrayBuffer: async () => {
        // The asset protocol sends at most 1000 KiB per range, so keep asking until the slice is full.
        const bytes = new Uint8Array(end - start);
        for (let filled = 0; filled < bytes.length; ) {
          const res = await fetch(url, { headers: { Range: `bytes=${start + filled}-${end - 1}` } });
          // Only a 206 is a range; a 200 would be the whole file.
          if (res.status !== 206) throw new Error(`Couldn't read the Video (HTTP ${res.status}).`);
          const part = new Uint8Array(await res.arrayBuffer());
          if (part.length === 0) throw new Error("Couldn't read the Video.");
          bytes.set(part, filled);
          filled += part.length;
        }
        return bytes.buffer;
      },
    }),
  };
}

/** A JPEG of the frame at about 1 s (or the middle of shorter Videos). Copied from the site's upload box. */
function makeThumbnail(url: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const fail = () => reject(new Error("Couldn't read the Video to make a thumbnail."));
    // The asset protocol is another origin; without CORS the canvas would be tainted and toBlob would throw.
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onloadedmetadata = () => (video.currentTime = Math.min(1, video.duration / 2));
    video.onseeked = () => {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")?.drawImage(video, 0, 0);
      canvas.toBlob((jpeg) => (jpeg ? resolve(jpeg) : fail()), "image/jpeg", 0.85);
    };
    video.onerror = fail;
    video.src = url;
  });
}
