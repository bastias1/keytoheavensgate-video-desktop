# 02: Account Window title and logo

**What to build:** The Account Window's "Heavensgate" heading becomes "keytoheavensgate": typed in Gate Script (1 s), each letter flickering into its readable letter left to right (0.8 s), then staying readable, with a caret that disappears once done. It plays each time the window opens; under reduced motion it shows the readable word, still. The logo (`/icon.svg` as a CSS mask, so it takes the text colour) sits above the title at about 64px, logged in and logged out. Spec stories 3–5.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] A pure title-timing function returns how many letters show and which are still Gate Script; Vitest tests cover typing, the reveal and the end
- [ ] Gate Script loads from `/fonts/gate-script.woff2`
- [ ] Logo above the title, in both states
- [ ] Manual: open the Account Window and watch it play once; check it with reduced motion on
