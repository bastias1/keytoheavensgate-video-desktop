# 02: Account Window title and logo

**What to build:** The Account Window's "Heavensgate" heading becomes "keytoheavensgate": typed in Gate Script (1 s), each letter flickering into its readable letter left to right (0.8 s), then staying readable, with a caret that disappears once done. It plays each time the window opens; under reduced motion it shows the readable word, still. The logo (`/icon.svg` as a CSS mask, so it takes the text colour) sits above the title at about 64px, logged in and logged out. Spec stories 3–5.

**Blocked by:** 01

**Status:** ready-for-human

- [x] A pure title-timing function returns how many letters show and which are still Gate Script; Vitest tests cover typing, the reveal and the end
- [x] Gate Script loads from `/fonts/gate-script.woff2`
- [x] Logo above the title, in both states
- [ ] Manual: open the Account Window and watch it play once; check it with reduced motion on

## Comments

**2026-12-04 (Claude):** Built. `titleAt` in `src/lib/title.ts` is the Front Page timing with the delete and pause dropped (3 Vitest tests). The heading is `text-4xl` (was `text-5xl` for the shorter "Heavensgate") so it fits the 440 px window. Seen in a browser at 440×600 with the Tauri calls faked: Gate Script typing, the reveal, then the readable word with no caret, logged in and logged out. Gate Script symbols are wider than the letters, so the word is a little wider mid-reveal and stays centred. Not seen: the real window, and reduced motion.
