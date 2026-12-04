# 04: "Your Videos" button in the Account Window

**What to build:** When logged in, the Account Window shows a "Your Videos" button next to Log out. It asks the site for a hand-off token and opens `/api/auth/desktop/open?token=…` in the default browser. An ended session forgets the token and shows the log-in form; an unreachable site shows the error in the window and opens nothing. Spec stories 6, 9, 10.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] `api::hand_off` returns the token, `SIGN_IN_AGAIN` on a 401, and the usual message when the site can't be reached; mockito tests cover each
- [ ] A command opens the browser at the open URL
- [ ] The button, its pending state and its error in the Account Window
- [ ] Manual: click it logged out of the browser, and logged in as someone else
