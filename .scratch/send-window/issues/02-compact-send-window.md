# 02: Compact Send Window in the bottom-right

**What to build:** The Send Window becomes a small pop-up about 360 px wide, only as tall as its content, at the bottom-right of the screen the mouse is on, just above the taskbar. It stays above other windows and in the taskbar. It shows "Uploading" with a "2 of 5 files" pill (the position of the file being sent now) and a "1 failed" note when needed, then only the current file: a video-file icon tile, its name, "48 MB of 75 MB" (or the current step's label before the upload), the bar and the percentage. Files added mid-queue grow the total without moving the window or taking focus. Spec stories 1–16, 19, 24.

**Blocked by:** 01

**Status:** ready-for-human

- [x] A pure queue-summary function returns the current position, the total, the failed count, the current file, and the line under its name; Vitest tests cover each
- [x] A pure placement function returns the bottom-right position in a work area with a small gap; Vitest tests cover it
- [x] The Send Window is placed on the monitor under the mouse, using its work area, and is always on top
- [x] The upload status keeps the bytes sent and the file size, so the MB line can be shown
- [x] Only the current file is shown, with the lucide `FileVideo` icon in a glass tile in the app's blue
- [x] A later "Send to Heavensgate" launch adds to the total and no longer brings the window to the front
- [ ] When every file sent, the Share Links are copied and the window closes, as today
- [ ] Manual: send 5 files and watch the count, the MB line and the bar; open it with the mouse on a second screen; check it stays above other windows

## Comments

**2026-12-02 (Claude):** Built in af52181, with a fix in 3c8e58b: Windows adds invisible 8 px borders, so the window had sat 8 px too far right. Now on PR bastias1/keytoheavensgate-video-desktop#1. Ticked = built and covered by tests or seen in the running app. Unticked = still needs a by-hand check.

Seen on one 1920×1080 screen:
- It opens bottom-right with an 11 px gap to the right and above the taskbar (12 px minus the 1 px border).
- A second launch changed the count to "1 of 2 files" without taking focus.

Not seen yet, because none of the test files was a real upload:
- The current-file view with the MB line, bar and percentage.
- Share Links copied and the window closing on its own.
- A second screen, or one with a different scale.

Left for a human: the Manual line, using a real clip.
