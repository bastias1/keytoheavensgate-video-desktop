/** A rectangle in physical pixels, as Tauri reports monitors and windows. */
export type Rect = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

export type Screen = {
  workArea: Rect;
  scaleFactor: number;
};

/** What Send Window placement needs from the desktop window system. */
export type SendWindowHost = {
  isMinimized(): Promise<boolean>;
  unminimize(): Promise<void>;
  isVisible(): Promise<boolean>;
  show(): Promise<void>;
  innerPosition(): Promise<Point>;
  outerPosition(): Promise<Point>;
  innerSize(): Promise<Size>;
  setPosition(pos: Point): Promise<void>;
  setSize(size: Size): Promise<void>;
  cursorPosition(): Promise<Point>;
  monitorFromPoint(x: number, y: number): Promise<Screen | null>;
  currentMonitor(): Promise<Screen | null>;
};

/** In logical pixels. */
const WIDTH = 360;
const GAP = 12;

/** Where the Send Window's bottom-right corner goes: the work area's, less a small gap. */
function workAreaCorner(workArea: Rect, scale: number): Point {
  const gap = Math.round(GAP * scale);
  return { x: workArea.x + workArea.width - gap, y: workArea.y + workArea.height - gap };
}

/**
 * The Send Window with its bottom-right corner at `corner`, as tall as its content (logical px)
 * up to half the work area's height, clamped inside the work area so its title bar stays reachable.
 */
function sendWindowRect(corner: Point, contentHeight: number, workArea: Rect, scale: number): Rect {
  const width = Math.round(WIDTH * scale);
  const height = Math.min(Math.round(contentHeight * scale), Math.floor(workArea.height / 2));
  const maxX = Math.max(workArea.x, workArea.x + workArea.width - width);
  const maxY = Math.max(workArea.y, workArea.y + workArea.height - height);
  const x = Math.min(Math.max(corner.x - width, workArea.x), maxX);
  const y = Math.min(Math.max(corner.y - height, workArea.y), maxY);
  return { x, y, width, height };
}

/**
 * Keeps the Send Window as tall as its content, growing upwards from its bottom-right corner, which starts
 * just above the taskbar of the screen under the mouse. Shows the window once it's in place.
 */
export function createSendWindowPlacer(
  host: SendWindowHost,
  onError: (error: unknown) => void = (e) => console.error("couldn't place the Send Window:", e),
) {
  let placed = false;
  // Content that changed while minimized: Windows reports a far-off, empty rect then, so fit on restore.
  let stale = false;
  let lastHeight = 0;
  // One at a time, so a resize never reads a half-applied one.
  let queue = Promise.resolve();

  const apply = async (contentHeight: number) => {
    lastHeight = contentHeight;
    if (await host.isMinimized()) {
      if (!placed) {
        // Launched over a minimized Account Window: unminimize so the Send Window isn't trapped in the taskbar.
        await host.unminimize();
      } else {
        stale = true;
        return;
      }
    }
    stale = false;

    let corner: Point | undefined;
    let monitor: Screen | null;
    if (placed) {
      // Wherever it is now, so a window the User dragged grows from there.
      const [at, size] = await Promise.all([host.innerPosition(), host.innerSize()]);
      corner = { x: at.x + size.width, y: at.y + size.height };
      monitor = await host.currentMonitor();
    } else {
      const mouse = await host.cursorPosition();
      monitor = (await host.monitorFromPoint(mouse.x, mouse.y)) ?? (await host.currentMonitor());
    }

    if (monitor) {
      const anchor = corner ?? workAreaCorner(monitor.workArea, monitor.scaleFactor);
      const rect = sendWindowRect(anchor, contentHeight, monitor.workArea, monitor.scaleFactor);
      // Moved first: reaching a screen with another scale makes Windows rescale the window and may shift it,
      // so the size is set after, then the position again.
      await host.setPosition({ x: rect.x, y: rect.y });
      await host.setSize({ width: rect.width, height: rect.height });
      // `rect` is the visible window; setPosition places the outer frame, which has invisible resize borders.
      const [outer, inner] = await Promise.all([host.outerPosition(), host.innerPosition()]);
      await host.setPosition({ x: rect.x - (inner.x - outer.x), y: rect.y - (inner.y - outer.y) });
    }

    // Only once: showing an already-visible window can activate it. No monitor found: shown where it is.
    if (!(await host.isVisible())) await host.show();
    placed = true;
  };

  const enqueue = (run: () => Promise<void>) => {
    queue = queue.then(run).catch(onError);
    return queue;
  };

  return {
    /** Fits the Send Window to `contentHeight` (logical px, including the title bar). */
    fit(contentHeight: number) {
      return enqueue(() => apply(contentHeight));
    },
    /** Re-applies the latest content height if the window resized while minimized. */
    restore() {
      return enqueue(async () => {
        if (stale) await apply(lastHeight);
      });
    },
  };
}
