import { expect, test, vi } from "vitest";
import { createSendWindowPlacer, type Point, type Screen, type SendWindowHost, type Size } from "@/lib/placement";

// A 1920×1080 screen with a 40 px taskbar at the bottom.
const primary: Screen = { workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 };
// A 150% second screen to the right.
const secondary: Screen = { workArea: { x: 1920, y: 0, width: 2560, height: 1392 }, scaleFactor: 1.5 };

type FakeWindowOptions = {
  visible?: boolean;
  minimized?: boolean;
  cursor?: Point;
  border?: Point;
  monitorAtCursor?: Screen | null;
  current?: Screen | null;
};

/** A fake window whose outer/inner frames track `setPosition`, `setSize`, and invisible Windows resize borders. */
function fakeWindow(options: FakeWindowOptions = {}) {
  const state = {
    visible: options.visible ?? false,
    minimized: options.minimized ?? false,
    outer: { x: 100, y: 100 },
    size: { width: 440, height: 600 },
    border: options.border ?? { x: 0, y: 0 },
    cursor: options.cursor ?? { x: 500, y: 500 },
    monitorAtCursor: "monitorAtCursor" in options ? options.monitorAtCursor! : primary,
    current: "current" in options ? options.current! : primary,
  };
  const visibleRect = () => ({
    x: state.outer.x + state.border.x,
    y: state.outer.y + state.border.y,
    width: state.size.width,
    height: state.size.height,
  });

  const host: SendWindowHost = {
    isMinimized: vi.fn(async () => state.minimized),
    unminimize: vi.fn(async () => {
      state.minimized = false;
    }),
    isVisible: vi.fn(async () => state.visible),
    show: vi.fn(async () => {
      state.visible = true;
    }),
    innerPosition: vi.fn(async () => ({ x: state.outer.x + state.border.x, y: state.outer.y + state.border.y })),
    outerPosition: vi.fn(async () => ({ ...state.outer })),
    innerSize: vi.fn(async () => ({ ...state.size })),
    setPosition: vi.fn(async (pos: Point) => {
      state.outer = { ...pos };
    }),
    setSize: vi.fn(async (size: Size) => {
      state.size = { ...size };
    }),
    cursorPosition: vi.fn(async () => ({ ...state.cursor })),
    monitorFromPoint: vi.fn(async () => state.monitorAtCursor),
    currentMonitor: vi.fn(async () => state.current),
  };

  return { state, host, visibleRect };
}

test("places the Send Window bottom-right of the monitor under the mouse, compensates invisible borders, and shows once", async () => {
  const { host, visibleRect } = fakeWindow({ border: { x: 7, y: 0 } });
  const placer = createSendWindowPlacer(host);

  await placer.fit(200);

  expect(visibleRect()).toEqual({ x: 1548, y: 828, width: 360, height: 200 });
  expect(host.show).toHaveBeenCalledTimes(1);

  await placer.fit(260);
  expect(host.show).toHaveBeenCalledTimes(1);
});

test("uses the 150% second screen's work area and scale when the cursor is there", async () => {
  const { host, visibleRect } = fakeWindow({ cursor: { x: 2500, y: 400 }, monitorAtCursor: secondary, current: secondary });
  const placer = createSendWindowPlacer(host);

  await placer.fit(200);

  expect(visibleRect()).toEqual({ x: 3922, y: 1074, width: 540, height: 300 });
});

test("growing keeps the bottom-right corner fixed even after the User drags the window, and caps at half the work area", async () => {
  const { state, host, visibleRect } = fakeWindow();
  const placer = createSendWindowPlacer(host);

  await placer.fit(200);
  // Simulate the User dragging the window so its bottom-right corner is at (1500, 900).
  state.outer = { x: 1500 - 360, y: 900 - 200 };

  await placer.fit(450);
  expect(visibleRect()).toEqual({ x: 1140, y: 450, width: 360, height: 450 });

  await placer.fit(900);
  expect(visibleRect()).toEqual({ x: 1140, y: 380, width: 360, height: 520 });
});

test("clamps inside the work area so dragging near the top or left edge never pushes the title bar off-screen when growing", async () => {
  const { state, host, visibleRect } = fakeWindow();
  const placer = createSendWindowPlacer(host);

  await placer.fit(140);
  // Dragged near the top-left corner (visible x = -20, y = 20).
  state.outer = { x: -20, y: 20 };

  await placer.fit(450);
  expect(visibleRect()).toEqual({ x: 0, y: 0, width: 360, height: 450 });
});

test("unminimizes on initial placement from a minimized Account Window, but respects a User-minimized Send Window until restored", async () => {
  const { state, host, visibleRect } = fakeWindow({ minimized: true, visible: true });
  const placer = createSendWindowPlacer(host);

  // Initial launch while Account Window was minimized: unminimizes and places.
  await placer.fit(200);
  expect(host.unminimize).toHaveBeenCalledTimes(1);
  expect(visibleRect()).toEqual({ x: 1548, y: 828, width: 360, height: 200 });

  // Now the User minimizes the Send Window mid-send; content changes defer until restore.
  state.minimized = true;
  await placer.fit(420);
  expect(host.unminimize).toHaveBeenCalledTimes(1);
  expect(visibleRect().height).toBe(200);

  // Restoring from the taskbar applies the deferred height.
  state.minimized = false;
  await placer.restore();
  expect(visibleRect()).toEqual({ x: 1548, y: 608, width: 360, height: 420 });
});

test("falls back from monitorFromPoint to currentMonitor on first placement, and never teleports to the cursor after showing", async () => {
  const fallback = fakeWindow({ monitorAtCursor: null, current: primary });
  await createSendWindowPlacer(fallback.host).fit(200);
  expect(fallback.visibleRect()).toEqual({ x: 1548, y: 828, width: 360, height: 200 });

  const noMonitor = fakeWindow({ monitorAtCursor: null, current: null });
  const placer = createSendWindowPlacer(noMonitor.host);
  await placer.fit(200);
  expect(noMonitor.host.show).toHaveBeenCalledTimes(1);

  // Later a monitor is reported: anchor from the window's live corner instead of re-reading cursorPosition.
  noMonitor.state.current = primary;
  await placer.fit(240);
  expect(noMonitor.host.cursorPosition).toHaveBeenCalledTimes(1);
});

test("serializes overlapping fits so a second resize waits for the first to finish", async () => {
  let releaseFirst!: () => void;
  const order: string[] = [];
  const { host, visibleRect } = fakeWindow();
  const baseSetSize = host.setSize;
  let calls = 0;
  host.setSize = vi.fn(async (size: Size) => {
    calls += 1;
    const id = calls;
    order.push(`start-${id}-${size.height}`);
    if (id === 1) await new Promise<void>((r) => (releaseFirst = r));
    await baseSetSize(size);
    order.push(`end-${id}-${size.height}`);
  });

  const placer = createSendWindowPlacer(host);
  const first = placer.fit(200);
  const second = placer.fit(320);

  await vi.waitFor(() => expect(order).toEqual(["start-1-200"]));
  releaseFirst();
  await Promise.all([first, second]);

  expect(order).toEqual(["start-1-200", "end-1-200", "start-2-320", "end-2-320"]);
  expect(visibleRect()).toEqual({ x: 1548, y: 708, width: 360, height: 320 });
});
