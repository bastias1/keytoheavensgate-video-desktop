# 04: "Your Videos" button in the Account Window

**What to build:** When logged in, the Account Window shows a "Your Videos" button next to Log out. It asks the site for a hand-off token and opens `/api/auth/desktop/open?token=…` in the default browser. An ended session forgets the token and shows the log-in form; an unreachable site shows the error in the window and opens nothing. Spec stories 6, 9, 10.

**Blocked by:** 03

**Status:** ready-for-human

- [x] `api::hand_off` returns the token, `SIGN_IN_AGAIN` on a 401, and the usual message when the site can't be reached; mockito tests cover each
- [x] A command opens the browser at the open URL
- [x] The button, its pending state and its error in the Account Window
- [ ] Manual: click it logged out of the browser, and logged in as someone else

## Comments

**2026-12-04 (Claude):** Built. `api::hand_off` has 4 mockito tests: the token, `SIGN_IN_AGAIN` on a 401, a refusal message, and a token that isn't only letters and digits refused, because it goes into a URL handed to Windows. The unreachable-site message comes from the shared `send` and is already tested. `open_your_videos` opens the browser with `explorer <url>`, so no new dependency. Seen in a browser with the Tauri calls faked: the button, "Opening…", and the unreachable-site error in the card. Not seen: a real browser actually opening and getting signed in. That needs the website branch `desktop-hand-off` deployed, or a build pointed at a local site with `HEAVENSGATE_SITE_URL`.

**2026-12-04 (Claude):** Fix: the first real try showed "Heavensgate sent an unexpected reply." The site's tokens use Better Auth's `generateRandomString` alphabet (`a-z`, `0-9`, `A-Z`, `-_`), but `hand_off` allowed only letters and digits. It now also allows `-` and `_`, and the test uses a token with both, not `"once"`.

**2026-12-04 (Claude):** Fix: on the first real click the button opened the Documents folder. `explorer <url>` doesn't treat an address with a query string as a link and falls back to Documents. It now runs `rundll32 url.dll,FileProtocolHandler <url>`, Windows' own handler for opening a URL in the default browser.
