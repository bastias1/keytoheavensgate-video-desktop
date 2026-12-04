import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import { currentMonitor, cursorPosition, getCurrentWindow, monitorFromPoint, type Monitor } from "@tauri-apps/api/window";
import { FileVideo } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Progress } from "@/components/ui/progress";
import { sendWindowRect, workAreaCorner } from "@/lib/placement";
import { fileName, summarize, type Status } from "@/lib/queue-summary";
import { checkFile, type ByteRanges } from "@/lib/upload-check";
import { SignInForm } from "./SignInForm";
import { TITLE_BAR_HEIGHT, TitleBar } from "./TitleBar";

/** `api::SIGN_IN_AGAIN` in Rust: the error for an ended (or missing) session. */
export const SIGN_IN_AGAIN = "Sign in again.";

/**
 * The Send Window: sends the files one at a time, showing only the current one, then copies every Share Link
 * once the list has been quiet for about 1 s, and closes if none failed.
 */
export function Send({ files, error }: { files: string[]; error: string | null }) {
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

  const { position, total, failed, current } = summarize(files, statuses);
  // No current file: every one is done or failed.
  const finished = !current;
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

  // On top while sending; once the queue ends it gets out of the way (it stays open only for failures).
  useEffect(() => void getCurrentWindow().setAlwaysOnTop(!finished), [finished]);

  const content = useRef<HTMLDivElement>(null);
  usePlaceSendWindow(content);

  const countFiles = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;
  const alertLine = (text: string | null) =>
    text && (
      <p role="alert" className="text-sm text-destructive">
        {text}
      </p>
    );

  return (
    <div className="flex h-screen flex-col">
      <TitleBar wordmark />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div ref={content} className="flex flex-col gap-3 px-4 pb-4">
          {finished ? (
            <>
              <p className="text-sm font-medium">
                {total - failed.length} of {countFiles(total)} sent
              </p>
              {failed.length > 0 && (
                <ul className="glass flex flex-col gap-3 rounded-2xl p-3">
                  {failed.map((file, i) => (
                    <li key={i} className="min-w-0">
                      <p className="truncate text-sm font-medium" title={file.name}>
                        {file.name}
                      </p>
                      {alertLine(file.message)}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">Uploading</span>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary tabular-nums">
                  {position} of {countFiles(total)}
                </span>
                {failed.length > 0 && <span className="text-xs text-destructive">{failed.length} failed</span>}
              </div>
              {signIn ? (
                <SignInForm
                  initialError={files.length > 1 ? "Log in to send your Videos." : "Log in to send your Video."}
                  onSignedIn={() => setSignIn(false)}
                />
              ) : (
                current && (
                  <div className="glass flex flex-col gap-3 rounded-2xl p-3">
                    <div className="flex items-center gap-3">
                      <div className="glass flex size-10 shrink-0 items-center justify-center rounded-xl text-primary">
                        <FileVideo className="size-5" aria-hidden />
                      </div>
                      <div className="min-w-0" aria-live="polite">
                        <p className="truncate text-sm font-medium" title={current.name}>
                          {current.name}
                        </p>
                        <p className="text-xs text-muted-foreground tabular-nums">{current.line}</p>
                      </div>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Progress value={current.progress * 100} aria-label="Upload progress" />
                      <span className="self-end text-xs text-muted-foreground tabular-nums">{Math.round(current.progress * 100)}%</span>
                    </div>
                  </div>
                )
              )}
            </>
          )}
          {alertLine(copyError)}
          {alertLine(error)}
        </div>
      </div>
    </div>
  );
}

/**
 * Keeps the Send Window as tall as its content, growing upwards from its bottom-right corner, which starts
 * just above the taskbar of the screen under the mouse. Shows the window once it's in place.
 */
function usePlaceSendWindow(content: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = content.current;
    if (!element) return;
    const win = getCurrentWindow();
    let corner: { x: number; y: number } | undefined;
    // Content that changed while minimised: Windows reports a far-off, empty rect then, so fit on restore.
    let stale = false;
    const fit = async () => {
      if (await win.isMinimized()) {
        stale = true;
        return;
      }
      stale = false;
      let monitor: Monitor | null;
      if (corner) {
        // Wherever it is now, so a window the User dragged grows from there.
        const [at, size] = await Promise.all([win.innerPosition(), win.innerSize()]);
        corner = { x: at.x + size.width, y: at.y + size.height };
        monitor = await currentMonitor();
      } else {
        const mouse = await cursorPosition();
        monitor = await monitorFromPoint(mouse.x, mouse.y);
      }
      if (monitor) {
        const { position, size } = monitor.workArea;
        const workArea = { x: position.x, y: position.y, width: size.width, height: size.height };
        corner ??= workAreaCorner(workArea, monitor.scaleFactor);
        const rect = sendWindowRect(corner, TITLE_BAR_HEIGHT + element.offsetHeight, workArea, monitor.scaleFactor);
        // Moved first: reaching a screen with another scale makes Windows rescale the window and may shift it,
        // so the size is set after, then the position again.
        await win.setPosition(new PhysicalPosition(rect.x, rect.y));
        await win.setSize(new PhysicalSize(rect.width, rect.height));
        // `rect` is the visible window; setPosition places the outer frame, which has invisible resize borders.
        const [outer, inner] = await Promise.all([win.outerPosition(), win.innerPosition()]);
        await win.setPosition(new PhysicalPosition(rect.x - (inner.x - outer.x), rect.y - (inner.y - outer.y)));
      }
      // Only once: showing an already-visible window can activate it. No monitor found: shown where it is.
      if (!(await win.isVisible())) await win.show();
    };
    // One at a time, so a resize never reads a half-applied one.
    let queue = Promise.resolve();
    const schedule = () => {
      queue = queue.then(fit).catch((e: unknown) => console.error("couldn't place the Send Window:", e));
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    const unlisten = win.onResized(() => stale && schedule());
    return () => {
      observer.disconnect();
      void unlisten.then((stop) => stop());
    };
  }, [content]);
}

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
  progress.onmessage = (sent) =>
    show(sent < size ? { step: "uploading", sent, size } : { step: "working", label: "Finishing…", progress: 1 });
  show({ step: "uploading", sent: 0, size });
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
