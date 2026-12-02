# Send Window redesign

**Status:** ready-for-agent

## Problem Statement

When a User sends files with "Send to Heavensgate", a tall 440×600 window opens in the middle of the screen and lists every file with its own status and bar. With ten files queued it is a long, scrolling list that covers whatever the User was doing, and it can end up behind other windows. The Windows title bar is grey and doesn't match the app's sky-and-glass look.

## Solution

The Send Window becomes a small pop-up in the bottom-right corner of the screen, like a Windows notification. It shows only the file being sent now, with a "2 of 5 files" count, and stays above other windows until the queue ends. Both windows lose the Windows title bar and get the app's own top row with minimise and close buttons, in the app's colours.

## User Stories

1. As a User, I want the Send Window to open in the bottom-right corner, so that it doesn't cover what I'm working on.
2. As a User with more than one screen, I want the Send Window to open on the screen my mouse is on, so that I see it where I'm looking.
3. As a User, I want the Send Window to sit just above the taskbar with a small gap, so that it looks like a Windows notification and never hides under the taskbar.
4. As a User, I want the Send Window to be about 360 px wide and only as tall as its content, so that it takes as little room as possible.
5. As a User, I want the Send Window to stay above all other windows while files are being sent, so that I can always see how far it has got.
6. As a User, I want the Send Window to stop staying on top once the queue ends, so that a window left open for failures doesn't get in my way.
7. As a User, I want to see only the file being sent now, so that the window stays small however many files I picked.
8. As a User, I want a "2 of 5 files" count, so that I know how far through the queue it is.
9. As a User, I want the count to show the position of the file being sent now, so that it never reads "0 of 5" while something is clearly uploading.
10. As a User, I want a "1 failed" note beside the count when a file has failed, so that I know about a failure even though only the current file is shown.
11. As a User, I want to see the current file's name with a video-file icon, so that I know which file is being sent.
12. As a User, I want to see "48 MB of 75 MB" under the file name while it uploads, so that I know how much is left.
13. As a User, I want a progress bar with the percentage under it, so that I can see progress at a glance.
14. As a User, I want to see the current step ("Checking the Video…", "Converting to MP4…", "Downloading FFmpeg…") in place of the MB line before the upload starts, so that I know the window hasn't frozen.
15. As a User who sends more files while a queue is running, I want the total to grow ("2 of 5" becomes "2 of 8"), so that I know they were added.
16. As a User who sends more files while a queue is running, I want the Send Window to stay where it is and not take focus, so that I can keep working.
17. As a User whose session ends mid-queue, I want the Send Window to grow upwards to show the log-in form, keeping its bottom-right corner in place, so that I can log in and let the queue carry on.
18. As a User who just logged in mid-queue, I want the Send Window to shrink back to its small size, so that it gets out of my way again.
19. As a User whose files all sent, I want the Share Links copied and the Send Window closed, as today, so that I can paste them straight into Discord.
20. As a User with failed files, I want the Send Window, once the queue ends, to grow upwards and list only the failed files with their reasons, so that I know what to fix.
21. As a User with many failed files, I want that list capped at about half the screen height and scrollable, so that the window never fills the screen.
22. As a User, I want to drag the Send Window by its top row, so that I can move it if it's in the way.
23. As a User, I want a minimise (–) button, so that I can hide the Send Window without stopping the queue.
24. As a User, I want the Send Window to stay in the taskbar, so that I can bring it back after minimising.
25. As a User, I want the close (×) button to close the Send Window and stop the queue at once, with no prompt, so that cancelling is one click.
26. As a User, I want the Send Window's top row to show a small "Heavensgate" wordmark, so that I know which app it is.
27. As a User, I want both windows in the app's light sky-and-glass colours, with no grey Windows title bar, so that the Desktop App looks like the site.
28. As a User, I want both windows to keep the Windows 11 rounded corners and shadow, so that they still feel like normal Windows windows.
29. As a User opening the Account Window from the Start menu, I want it to keep its current size and stay centred, so that logging in or out feels as it does today.
30. As a User opening the Account Window, I want only the – and × buttons in its top row and the large "Heavensgate" heading without the subtitle, so that the name isn't shown twice.
31. As a User, I want the window to appear already in place, so that I never see it flash in the centre before it moves.
32. As a keyboard or screen-reader User, I want the – and × buttons to be real labelled buttons, so that I can use them without a mouse.

## Implementation Decisions

- **One window, two layouts.** The app keeps its single window. Whether it is the Send Window or the Account Window is still decided by whether any files are queued.
- **No Windows title bar.** The window config turns window decorations off and starts the window hidden. The window keeps its Windows 11 shadow and rounded corners.
- **Window handling in the front end.** Size, position, staying on top, showing and minimising use Tauri's window API from the front end. The Rust side changes only config and capabilities (the window permissions for size, position, always on top, show, minimise and dragging). The Account Window is centred at its current size and then shown. The Send Window is sized and placed bottom-right, then shown.
- **Placement.** The Send Window goes in the bottom-right of the usable area (the work area, excluding the taskbar) of the monitor under the mouse, with a small gap. When it grows, its bottom-right corner stays fixed and it grows upwards. Its height follows the content, capped at about half the work area's height, beyond which the content scrolls.
- **Title row.** A shared top row is the drag region and holds the – and × buttons; the Send Window's row also shows the small "Heavensgate" wordmark. Minimise and close call the window API. Close keeps today's behaviour: the window closes, the queue stops, and the app's exit cleanup still deletes leftover remuxes.
- **Queue summary.** A pure function turns the queue (the file list and each file's status) into what the Send Window shows: the position of the current file, the total, the failed count, the current file, and its line under the name (the MB-of-MB text while uploading, otherwise the step's label). It is not the "finished" check, which stays as it is.
- **Progress in bytes.** The upload status keeps the bytes sent and the file size, not only a fraction, so the MB line can be shown.
- **Focus.** A later "Send to Heavensgate" launch no longer brings the window to the front, since it is already on top; it only adds the file to the queue.
- **End of queue.** Copying the Share Links and closing when every file sent is unchanged. If any failed, the window drops always-on-top and shows the failed list.
- **Colours.** The existing theme tokens and the `glass` look are used; the mockup's dark colours are not.

## Testing Decisions

- Tests check what the User would see, through pure functions, not component internals.
- **Queue summary:** Vitest tests for the counter position, the total growing mid-queue, the failed count, and the line under the file name for each step.
- **Placement:** Vitest tests for the bottom-right position in a given work area, growing upwards with the bottom-right corner fixed, and the half-height cap.
- Prior art: the existing Vitest tests for the upload checks.
- By hand in the running app, per ticket: no Windows title bar, dragging, – and ×, rounded corners and shadow, staying on top, opening on the screen the mouse is on, and no flash in the centre.

## Out of Scope

- Upload speed and time left.
- A dark mode or the mockup's dark colours.
- The site's WebGL sky.
- A "Are you sure?" prompt on close.
- Retrying a failed file from the window.
- Changing how files are queued, checked, remuxed or uploaded.

## Further Notes

- The mockup the User shared was used as a layout template only: the title row, the "Uploading" label with the count pill, the file tile with name and size line, and the bar with the percentage.
- Glossary terms Send Window and Account Window were added for this work.
