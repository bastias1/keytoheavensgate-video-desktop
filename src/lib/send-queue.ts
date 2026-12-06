import { SignInAgain } from "@/lib/desktop";
import { fileName, summarize, type Status } from "@/lib/queue-summary";

/** What the Send Queue needs from the app. */
export type SendQueueDesktop = {
  /** Sends one file and returns its Share Link; rejects with `SignInAgain` when logged out. */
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
  // True while waiting out `quietMs` (and copying/closing) after every file succeeded, so the window doesn't shrink before closing.
  let settling = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const buildView = (): SendView => {
    const summary = summarize(files, statuses);
    if (!summary.current && settling && summary.failed.length === 0 && files.length > 0) {
      return {
        ...summary,
        current: { name: fileName(files[files.length - 1]), line: "Finishing…", progress: 1 },
        signIn,
        copyError,
      };
    }
    return { ...summary, signIn, copyError };
  };

  let view: SendView = buildView();

  const update = () => {
    view = buildView();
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
    if (busy || signIn) {
      update();
      return;
    }
    const next = files.findIndex((_, i) => !statuses[i]);
    if (next === -1) {
      settling = files.length > 0 && !statuses.some((s) => s?.step === "failed");
      update();
      if (files.length > 0) timer = setTimeout(finish, quietMs);
      return;
    }
    settling = false;
    busy = true;
    update();
    let settled = false;
    const settle = (status: Status | undefined) => {
      settled = true;
      busy = false;
      statuses = [...statuses];
      statuses[next] = status;
      advance();
    };
    // A progress message can arrive after the send resolves; it mustn't undo the result.
    desktop.sendOne(files[next], (status) => settled || set(next, status)).then(
      (link) => settle({ step: "done", link }),
      (e: unknown) => {
        if (!(e instanceof SignInAgain)) return settle({ step: "failed", message: e instanceof Error ? e.message : String(e) });
        // Back to waiting: it's sent again after logging in.
        signIn = true;
        settle(undefined);
      },
    );
  }

  async function finish() {
    const count = files.length;
    const links = statuses.flatMap((s) => (s?.step === "done" ? [s.link] : []));
    copyError = null;
    try {
      if (links.length > 0) await desktop.copyShareLinks(links);
      if (links.length < count) {
        settling = false;
        update();
        return;
      }
      // Stay open and send newly picked files if another launch arrived while the links were being copied.
      const latest = await desktop.filesToSend();
      if (latest.length > count) {
        settling = false;
        setFiles(latest);
        return;
      }
      await desktop.close();
    } catch (e) {
      settling = false;
      copyError = e instanceof Error ? e.message : String(e);
      update();
    }
  }

  /** The files to send, append-only: a longer list adds files (and restarts the quiet wait); equal or shorter lists are ignored. */
  function setFiles(next: string[]) {
    if (next.length <= files.length) return;
    files = next;
    copyError = null;
    settling = false;
    advance();
  }

  return {
    setFiles,
    /** Logged in again: send the file that was waiting. */
    resume() {
      signIn = false;
      advance();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    view: () => view,
  };
}
