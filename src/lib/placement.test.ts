import { expect, test } from "vitest";
import { sendWindowRect, workAreaCorner } from "@/lib/placement";

// A 1920×1080 screen with a 40 px taskbar at the bottom.
const workArea = { x: 0, y: 0, width: 1920, height: 1040 };

test("the Send Window sits bottom-right of the work area, 360 px wide, with a small gap", () => {
  expect(sendWindowRect(workAreaCorner(workArea, 1), 200, workArea, 1)).toEqual({ x: 1548, y: 828, width: 360, height: 200 });
});

test("on a 150% second screen to the right, it uses that screen's work area and scale", () => {
  const second = { x: 1920, y: 0, width: 2560, height: 1392 };
  expect(sendWindowRect(workAreaCorner(second, 1.5), 200, second, 1.5)).toEqual({ x: 3922, y: 1074, width: 540, height: 300 });
});

test("growing keeps the bottom-right corner where it is, even after a drag", () => {
  const corner = { x: 1500, y: 900 };
  expect(sendWindowRect(corner, 200, workArea, 1)).toEqual({ x: 1140, y: 700, width: 360, height: 200 });
  expect(sendWindowRect(corner, 450, workArea, 1)).toEqual({ x: 1140, y: 450, width: 360, height: 450 });
});

test("it never grows past half the work area's height", () => {
  expect(sendWindowRect(workAreaCorner(workArea, 1), 900, workArea, 1)).toEqual({ x: 1548, y: 508, width: 360, height: 520 });
});
