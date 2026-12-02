# 01: Custom title bar on both windows

**What to build:** Both windows lose the grey Windows title bar and get the app's own top row in the app's colours: you drag the window by it, and it has minimise (–) and close (×) buttons. The Send Window's row also shows a small "Heavensgate" wordmark. The Account Window keeps its size, stays centred, and keeps the large "Heavensgate" heading but drops the subtitle. The window appears already in place, with no flash. Spec stories 22, 23, 25–32.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Window decorations are off and the window starts hidden; it is shown once it is sized and placed
- [ ] The top row is a drag region with labelled – and × buttons that minimise and close the window
- [ ] × closes the window and stops the queue with no prompt; leftover remuxes are still deleted on exit
- [ ] The Send Window's top row shows a small "Heavensgate" wordmark; the Account Window's shows only the buttons
- [ ] The Account Window keeps its current size, is centred, and shows the large heading without the subtitle
- [ ] Colours come from the existing theme tokens and the `glass` look
- [ ] Manual: no Windows title bar, the rounded corners and shadow are kept, dragging works, – and × work, no flash in the centre
