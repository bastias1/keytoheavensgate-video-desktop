# 03: Send Window grows for log-in and failures

**What to build:** When the session ends mid-queue, the Send Window grows upwards, keeping its bottom-right corner in place, to show the log-in form, and shrinks back once the User has logged in. When the queue ends with failures, it grows upwards the same way to list only the failed files with their reasons, capped at about half the screen height and scrolling beyond that, and stops staying on top. Spec stories 6, 17, 18, 20, 21.

**Blocked by:** 02

**Status:** ready-for-human

- [x] The placement function keeps the bottom-right corner fixed as the height changes and caps it at about half the work area's height; Vitest tests cover both
- [x] The window's height follows its content when the log-in form appears and when it goes
- [x] At the end of the queue with failures, the window lists only the failed files with their reasons, scrolls past the cap, and drops always-on-top
- [x] A Share Link copy error is shown in the same end view
- [ ] Manual: log out in the Account Window, send a file, log in from the Send Window and watch it shrink back; send a non-H.264 file with a good one and check the failed list

## Comments

**2026-12-02 (Claude):** Built in af52181, on PR bastias1/keytoheavensgate-video-desktop#1. Ticked = built and covered by tests or seen in the running app.

Seen:
- The window grew upwards for the log-in form after the session ended.
- After logging in, it shrank to the end view, keeping its bottom-right corner.
- The end view listed both failed files with their reasons.
- It was no longer on top once the queue ended (Windows reported it as not topmost).

Not seen:
- Shrinking back to the small current-file view. Both test files failed straight away.
- The list scrolling once it passes half the screen height.
- A Share Link copy error.

Left for a human: the Manual line with one good file and one non-H.264 file.
