# 02: Compact Send Window in the bottom-right

**What to build:** The Send Window becomes a small pop-up about 360 px wide, only as tall as its content, at the bottom-right of the screen the mouse is on, just above the taskbar. It stays above other windows and in the taskbar. It shows "Uploading" with a "2 of 5 files" pill (the position of the file being sent now) and a "1 failed" note when needed, then only the current file: a video-file icon tile, its name, "48 MB of 75 MB" (or the current step's label before the upload), the bar and the percentage. Files added mid-queue grow the total without moving the window or taking focus. Spec stories 1–16, 19, 24.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] A pure queue-summary function returns the current position, the total, the failed count, the current file, and the line under its name; Vitest tests cover each
- [ ] A pure placement function returns the bottom-right position in a work area with a small gap; Vitest tests cover it
- [ ] The Send Window is placed on the monitor under the mouse, using its work area, and is always on top
- [ ] The upload status keeps the bytes sent and the file size, so the MB line can be shown
- [ ] Only the current file is shown, with the lucide `FileVideo` icon in a glass tile in the app's blue
- [ ] A later "Send to Heavensgate" launch adds to the total and no longer brings the window to the front
- [ ] When every file sent, the Share Links are copied and the window closes, as today
- [ ] Manual: send 5 files and watch the count, the MB line and the bar; open it with the mouse on a second screen; check it stays above other windows
