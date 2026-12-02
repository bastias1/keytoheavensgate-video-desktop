/** A rectangle in physical pixels, as Tauri reports monitors and windows. */
export type Rect = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };

/** In logical pixels. */
const WIDTH = 360;
const GAP = 12;

/** Where the Send Window's bottom-right corner goes: the work area's, less a small gap. */
export function workAreaCorner(workArea: Rect, scale: number): Point {
  const gap = Math.round(GAP * scale);
  return { x: workArea.x + workArea.width - gap, y: workArea.y + workArea.height - gap };
}

/**
 * The Send Window with its bottom-right corner at `corner`, as tall as its content (logical px)
 * up to half the work area's height; past that the content scrolls.
 */
export function sendWindowRect(corner: Point, contentHeight: number, workArea: Rect, scale: number): Rect {
  const width = Math.round(WIDTH * scale);
  const height = Math.min(Math.round(contentHeight * scale), Math.floor(workArea.height / 2));
  return { x: corner.x - width, y: corner.y - height, width, height };
}
