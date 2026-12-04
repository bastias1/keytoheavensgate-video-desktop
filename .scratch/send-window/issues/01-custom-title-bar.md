# 01: Custom title bar on both windows

**What to build:** Both windows lose the grey Windows title bar and get the app's own top row in the app's colours: you drag the window by it, and it has minimise (–) and close (×) buttons. The Send Window's row also shows a small "Heavensgate" wordmark. The Account Window keeps its size, stays centred, and keeps the large "Heavensgate" heading but drops the subtitle. The window appears already in place, with no flash. Spec stories 22, 23, 25–32.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] Window decorations are off and the window starts hidden; it is shown once it is sized and placed
- [x] The top row is a drag region with labelled – and × buttons that minimise and close the window
- [x] × closes the window and stops the queue with no prompt; leftover remuxes are still deleted on exit
- [x] The Send Window's top row shows a small "Heavensgate" wordmark; the Account Window's shows only the buttons
- [x] The Account Window keeps its current size, is centred, and shows the large heading without the subtitle
- [x] Colours come from the existing theme tokens and the `glass` look
- [x] Manual: no Windows title bar, the rounded corners and shadow are kept, dragging works, – and × work, no flash in the centre

## Comments

**2026-12-02 (Claude):** Done in af52181, on PR bastias1/keytoheavensgate-video-desktop#1. Checked by hand in a debug build on Windows 11: no Windows title bar, rounded corners kept, dragging works, – minimises, × closes and exits the app, and launching again from the Start menu brings a minimised window back. The shadow and "no flash" were judged by eye from screenshots. Deleting leftover remuxes on exit is existing code that was not changed, and it wasn't re-tested with a close mid-remux.
