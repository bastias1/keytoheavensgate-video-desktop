/** A file's state in the Send Window; `undefined` while it waits its turn. */
export type Status =
  | { step: "working"; label: string; progress?: number }
  | { step: "uploading"; sent: number; size: number }
  | { step: "done"; link: string }
  | { step: "failed"; message: string };

/** What the Send Window shows for the queue. */
export function summarize(files: string[], statuses: (Status | undefined)[]) {
  const current = files.findIndex((_, i) => !isFinished(statuses[i]));
  const status = statuses[current];
  return {
    position: current === -1 ? files.length : current + 1,
    total: files.length,
    current:
      current === -1
        ? undefined
        : status?.step === "uploading"
          ? { name: fileName(files[current]), line: `${mb(status.sent)} of ${mb(status.size)}`, progress: status.sent / status.size }
          : {
              name: fileName(files[current]),
              line: status?.step === "working" ? status.label : "Waiting…",
              progress: (status?.step === "working" && status.progress) || 0,
            },
    failed: files.flatMap((path, i) => {
      const s = statuses[i];
      return s?.step === "failed" ? [{ name: fileName(path), message: s.message }] : [];
    }),
  };
}

// Decimal MB, like the site's Upload Limits.
const mb = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

const isFinished = (s: Status | undefined) => s?.step === "done" || s?.step === "failed";
