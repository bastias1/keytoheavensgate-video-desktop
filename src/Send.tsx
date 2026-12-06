import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import { currentMonitor, cursorPosition, getCurrentWindow, monitorFromPoint, type Monitor } from "@tauri-apps/api/window";
import { FileVideo } from "lucide-react";
import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Progress } from "@/components/ui/progress";
import * as desktop from "@/lib/desktop";
import { createSendWindowPlacer, type Screen, type SendWindowHost } from "@/lib/placement";
import { createSendQueue } from "@/lib/send-queue";
import { createVideoSender } from "@/lib/send-video";
import { makeThumbnail } from "@/lib/thumbnail";
import { SignInForm } from "./SignInForm";
import { TITLE_BAR_HEIGHT, TitleBar } from "./TitleBar";

/** The Send Window: shows the Send Queue, only the file being sent now, and the failures once it ends. */
export function Send({ files, error }: { files: string[]; error: string | null }) {
  const [queue] = useState(() =>
    createSendQueue({
      sendOne: createVideoSender({ ...desktop, makeThumbnail }),
      copyShareLinks: desktop.copyShareLinks,
      filesToSend: desktop.filesToSend,
      close: () => getCurrentWindow().close(),
    }),
  );
  useEffect(() => queue.setFiles(files), [queue, files]);
  const { position, total, failed, current, signIn, copyError } = useSyncExternalStore(queue.subscribe, queue.view);
  // No current file: every one is done or failed.
  const finished = !current;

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
                  onSignedIn={queue.resume}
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

function toScreen(monitor: Monitor | null): Screen | null {
  if (!monitor) return null;
  const { position, size } = monitor.workArea;
  return {
    workArea: { x: position.x, y: position.y, width: size.width, height: size.height },
    scaleFactor: monitor.scaleFactor,
  };
}

function tauriSendWindowHost(): SendWindowHost {
  const win = getCurrentWindow();
  return {
    isMinimized: () => win.isMinimized(),
    unminimize: () => win.unminimize(),
    isVisible: () => win.isVisible(),
    show: () => win.show(),
    innerPosition: () => win.innerPosition(),
    outerPosition: () => win.outerPosition(),
    innerSize: () => win.innerSize(),
    setPosition: (pos) => win.setPosition(new PhysicalPosition(pos.x, pos.y)),
    setSize: (size) => win.setSize(new PhysicalSize(size.width, size.height)),
    cursorPosition: () => cursorPosition(),
    monitorFromPoint: (x, y) => monitorFromPoint(x, y).then(toScreen),
    currentMonitor: () => currentMonitor().then(toScreen),
  };
}

/** Wires the Send Window's content height and restore events to the placement module. */
function usePlaceSendWindow(content: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = content.current;
    if (!element) return;
    const placer = createSendWindowPlacer(tauriSendWindowHost());
    const observer = new ResizeObserver(() => void placer.fit(TITLE_BAR_HEIGHT + element.offsetHeight));
    observer.observe(element);
    const unlisten = getCurrentWindow().onResized(() => void placer.restore());
    return () => {
      observer.disconnect();
      void unlisten.then((stop) => stop());
    };
  }, [content]);
}
