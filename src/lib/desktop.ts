// The app's Rust commands (`generate_handler!` in src-tauri/src/lib.rs), typed. Each rejects with an Error:
// `SignInAgain` when the session ended (or there is none), otherwise one carrying the command's message.
import { Channel, invoke, type InvokeArgs } from "@tauri-apps/api/core";
import type { UploadLimits } from "@/lib/upload-check";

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

export const fileSize = (path: string) => call<number>("file_size", { path });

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
