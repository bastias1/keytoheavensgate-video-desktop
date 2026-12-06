// The app's Rust commands (`generate_handler!` in src-tauri/src/lib.rs), typed. Each rejects with an Error:
// `SignInAgain` when the session ended (or there is none), otherwise one carrying the command's message.
import { Channel, convertFileSrc, invoke, type InvokeArgs } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { ByteRanges, UploadLimits } from "@/lib/upload-check";

/** The session ended, or no one is logged in: show the log-in form. */
export class SignInAgain extends Error {
  constructor() {
    super(SIGN_IN_AGAIN);
  }
}

/** `api::SIGN_IN_AGAIN` in Rust. */
const SIGN_IN_AGAIN = "Sign in again.";

async function call<T>(command: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    // Commands reject with their message string; a broken bridge rejects with an Error.
    if (e === SIGN_IN_AGAIN) throw new SignInAgain();
    throw e instanceof Error ? e : new Error(String(e));
  }
}

/** What the app declares about a Video: `api::Upload`. */
export type Upload = { title: string; size: number; width: number; height: number; duration: number };

/** Signs in and returns the username; the session is remembered only if `remember`. */
export const signIn = (username: string, password: string, remember: boolean) =>
  call<string>("sign_in", { username, password, remember });

/** Who is logged in, checked with the site; null when no one is. */
export const currentUser = () => call<string | null>("current_user");

export const signOut = () => call<void>("sign_out");

/** The Picked Files, in order; empty when opened from the Start menu. */
export const filesToSend = () => call<string[]>("files_to_send");

/**
 * Watches the Picked Files from startup onwards, ignoring stale shorter snapshots so out-of-order reads
 * can never shrink the list. Returns a stop function.
 */
export function watchPickedFiles(onFiles: (files: string[]) => void, onError: (message: string) => void): () => void {
  let stopped = false;
  let seen: number | undefined;
  const deliver = (next: string[]) => {
    if (stopped) return;
    if (seen !== undefined && next.length <= seen) return;
    seen = next.length;
    onFiles(next);
  };
  // Read only once listening, so a file forwarded in between isn't missed.
  const unlisten = listen<string[]>("files-changed", (event) => deliver(event.payload));
  unlisten.then(
    () =>
      filesToSend().then(deliver, (e: unknown) => {
        if (!stopped) onError(e instanceof Error ? e.message : String(e));
      }),
    (e: unknown) => {
      if (!stopped) onError(e instanceof Error ? e.message : String(e));
    },
  );
  return () => {
    stopped = true;
    void unlisten.then((stop) => stop(), () => {});
  };
}

export const fileSize = (path: string) => call<number>("file_size", { path });

/** Reads byte ranges of a Picked File through the asset protocol, so a large Video is never loaded whole. */
export function readRanges(path: string, size: number): ByteRanges {
  const url = convertFileSrc(path);
  return {
    size,
    slice: (start, end) => ({
      arrayBuffer: async () => {
        // The asset protocol sends at most 1000 KiB per range, so keep asking until the slice is full.
        const bytes = new Uint8Array(Math.max(0, end - start));
        for (let filled = 0; filled < bytes.length; ) {
          const res = await fetch(url, { headers: { Range: `bytes=${start + filled}-${end - 1}` } });
          // Only a 206 is a range; a 200 would be the whole file.
          if (res.status !== 206) throw new Error(`Couldn't read the Video (HTTP ${res.status}).`);
          const part = new Uint8Array(await res.arrayBuffer());
          if (part.length === 0) throw new Error("Couldn't read the Video.");
          const take = Math.min(part.length, bytes.length - filled);
          bytes.set(take < part.length ? part.subarray(0, take) : part, filled);
          filled += take;
        }
        return bytes.buffer;
      },
    }),
  };
}

/** The site's Upload Limits; needs no session. */
export const uploadLimits = () => call<UploadLimits>("upload_limits");

/** Remuxes a picked `.mkv` to a temporary `.mp4` and returns its path; `onDownload` gets FFmpeg's downloaded fraction. */
export function remux(path: string, onDownload: (done: number) => void) {
  const progress = new Channel<number>();
  progress.onmessage = onDownload;
  return call<string>("remux", { path, progress });
}

/** Deletes a temporary `.mp4` from `remux`. */
export const discardRemux = (path: string) => call<void>("discard_remux", { path });

/** Uploads a Picked File with its thumbnail and returns its Share Link; `onSent` gets the bytes sent so far. */
export async function sendVideo(path: string, upload: Upload, thumbnail: Blob, onSent: (bytes: number) => void) {
  const progress = new Channel<number>();
  progress.onmessage = onSent;
  // Plain numbers: a Uint8Array would reach Rust as an object, not a Vec<u8>.
  const bytes = Array.from(new Uint8Array(await thumbnail.arrayBuffer()));
  return call<string>("send_video", { path, upload, thumbnail: bytes, progress });
}

/** Opens Your Videos in the default browser, already signed in. */
export const openYourVideos = () => call<void>("open_your_videos");

/** Puts the Share Links on the clipboard and says so in a Windows notification. */
export const copyShareLinks = (links: string[]) => call<void>("copy_share_links", { links });
