import { summarize, type Status } from "@/lib/queue-summary";

/** `api::SIGN_IN_AGAIN` in Rust: the error for an ended (or missing) session. */
export const SIGN_IN_AGAIN = "Sign in again.";

/** What the Send Queue needs from the app. */
export type SendQueueDesktop = {
  /** Sends one file and returns its Share Link; rejects with `SIGN_IN_AGAIN` when logged out. */
  sendOne(path: string, show: (status: Status) => void): Promise<string>;
  copyShareLinks(links: string[]): Promise<void>;
  /** Every file passed so far, read again from the app. */
  filesToSend(): Promise<string[]>;
  close(): Promise<void>;
};

export type SendView = ReturnType<typeof summarize> & { signIn: boolean; copyError: string | null };

/**
 * The Send Window's queue: sends the files one at a time, pauses for a log-in when the session ended, then copies
 * every Share Link once the list has been quiet for `quietMs`, and closes if none failed.
 */
export function createSendQueue(desktop: SendQueueDesktop, quietMs = 1000) {
  let files: string[] = [];
  let statuses: (Status | undefined)[] = [];
  let signIn = false;
  let copyError: string | null = null;
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  let view: SendView = { ...summarize(files, statuses), signIn, copyError };

  const update = () => {
    view = { ...summarize(files, statuses), signIn, copyError };
    for (const listener of listeners) listener();
  };
  const set = (i: number, status: Status | undefined) => {
    statuses = [...statuses];
    statuses[i] = status;
    update();
  };

  /** Sends the next waiting file, or, with none left, (re)starts the quiet wait before copying. */
  function advance() {
    clearTimeout(timer);
    if (busy || signIn) return;
    const next = files.findIndex((_, i) => !statuses[i]);
    if (next === -1) {
      timer = setTimeout(finish, quietMs);
      return;
    }
    busy = true;
    let settled = false;
    const settle = (status: Status | undefined) => {
      settled = true;
      busy = false;
      set(next, status);
      advance();
    };
    // A progress message can arrive after the send resolves; it mustn't undo the result.
    desktop.sendOne(files[next], (status) => settled || set(next, status)).then(
      (link) => settle({ step: "done", link }),
      (e: unknown) => {
        // Commands reject with their message string; the checks and the thumbnail throw Errors.
        if (e !== SIGN_IN_AGAIN) return settle({ step: "failed", message: e instanceof Error ? e.message : String(e) });
        // Back to waiting: it's sent again after logging in.
        signIn = true;
        settle(undefined);
      },
    );
  }

  async function finish() {
    const count = files.length;
    const links = statuses.flatMap((s) => (s?.step === "done" ? [s.link] : []));
    try {
      if (links.length > 0) await desktop.copyShareLinks(links);
      // Stay open if another launch added a file while the links were being copied.
      const latest = await desktop.filesToSend();
      if (links.length === count && latest.length === count) await desktop.close();
    } catch (e) {
      copyError = String(e);
      update();
    }
  }

  return {
    /** The files to send, append-only: a longer list adds files (and restarts the quiet wait), the same list is ignored. */
    setFiles(next: string[]) {
      if (next.length === files.length) return;
      files = next;
      update();
      advance();
    },
    /** Logged in again: send the file that was waiting. */
    resume() {
      signIn = false;
      update();
      advance();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    view: () => view,
  };
}
