import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { Progress } from "@/components/ui/progress";
import { checkFile, type ByteRanges } from "@/lib/upload-check";
import { SignInForm } from "./SignInForm";

export type FileToSend = { path: string; size: number };

/** `api::SIGN_IN_AGAIN` in Rust: the error for an ended (or missing) session. */
const SIGN_IN_AGAIN = "Sign in again.";

type Status =
  | { step: "working"; label: string; progress?: number }
  | { step: "sign-in" }
  | { step: "error"; message: string };

/** The window "Send to Heavensgate" opens: checks the file, uploads it, copies the Share Link and closes. */
export function Send({ file }: { file: FileToSend }) {
  const [status, setStatus] = useState<Status>({ step: "working", label: "Checking who is logged in…" });
  const started = useRef(false);
  const name = file.path.split(/[\\/]/).pop() ?? file.path;

  async function send() {
    try {
      setStatus({ step: "working", label: "Checking who is logged in…" });
      if (!(await invoke<string | null>("current_user"))) return setStatus({ step: "sign-in" });
      setStatus({ step: "working", label: "Checking the Video…" });
      const url = convertFileSrc(file.path);
      const check = await checkFile(assetRanges(url, file.size));
      if (!check.ok) return setStatus({ step: "error", message: check.reason });
      const thumbnail = await makeThumbnail(url);

      // Cut to 100 UTF-16 units like the site counts, without leaving half an emoji.
      const title = name.replace(/\.[^.]+$/, "").slice(0, 100).replace(/[\uD800-\uDBFF]$/, "");
      const upload = { title, size: file.size, width: check.width, height: check.height, duration: check.duration };
      const progress = new Channel<number>();
      progress.onmessage = (bytes) =>
        setStatus(bytes < file.size ? { step: "working", label: "Uploading…", progress: bytes / file.size } : { step: "working", label: "Finishing…", progress: 1 });
      setStatus({ step: "working", label: "Uploading…", progress: 0 });
      const link = await invoke<string>("send_video", {
        upload,
        // Plain numbers: a Uint8Array would reach Rust as an object, not a Vec<u8>.
        thumbnail: Array.from(new Uint8Array(await thumbnail.arrayBuffer())),
        progress,
      });

      await invoke("copy_share_link", { link });
      await getCurrentWindow().close();
    } catch (e) {
      if (e === SIGN_IN_AGAIN) return setStatus({ step: "sign-in" });
      // Commands reject with their message string; the checks and the thumbnail throw Errors.
      setStatus({ step: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }

  useEffect(() => {
    // StrictMode runs effects twice in development; send only once.
    if (started.current) return;
    started.current = true;
    send();
  }, []);

  if (status.step === "sign-in") return <SignInForm initialError="Log in to send your Video." onSignedIn={send} />;

  return (
    <div className="glass flex flex-col gap-4 rounded-3xl p-6">
      <p className="truncate font-medium" title={file.path}>
        {name}
      </p>
      {status.step === "working" && (
        <div className="flex flex-col gap-2" aria-live="polite">
          <span className="text-sm text-muted-foreground">
            {status.label}
            {status.progress !== undefined && ` ${Math.round(status.progress * 100)}%`}
          </span>
          {status.progress !== undefined && <Progress value={status.progress * 100} aria-label="Upload progress" />}
        </div>
      )}
      {status.step === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {status.message}
        </p>
      )}
    </div>
  );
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
