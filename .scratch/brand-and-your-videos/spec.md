# Brand icon, Account Window title, and Your Videos

**Status:** ready-for-agent

## Problem Statement

The Desktop App still has Tauri's default yellow-and-teal icon. The Account Window carries a plain "Heavensgate" heading that looks nothing like the Front Page. A User who wants to watch the Videos they've sent has to open the site and log in again by hand.

## Solution

- The app icon becomes the Heavensgate logo, white on an ink (`#1f2a33`) rounded square.
- The Account Window's heading becomes the Front Page title: "keytoheavensgate", typed in Gate Script, turning readable left to right, played once each time the window opens. The logo sits above it at about 64px, in the text colour, both logged in and logged out.
- A "Your Videos" button next to Log out opens Your Videos in the User's browser, already logged in as the app's User (ADR 0005 in the website repo).

## User Stories

1. As a User, I want the taskbar, Start menu and installer to show the Heavensgate logo, so that I recognise the app.
2. As a User, I want the icon readable on both light and dark taskbars.
3. As a User, I want the Account Window to show the logo and the "keytoheavensgate" title like the Front Page, so that the app feels like Heavensgate.
4. As a User, I want the title to play once and then stay readable, so that it doesn't distract me while I log in.
5. As a User with reduced motion on, I want the title shown readable and still.
6. As a logged-in User, I want a "Your Videos" button that opens my Videos in my browser without typing my password.
7. As a User whose browser is logged in as someone else, I want "Your Videos" to switch it to me.
8. As a User, I want logging out of the app to leave my browser logged in.
9. As a User whose app session ended, I want "Your Videos" to show the log-in form.
10. As a User offline, I want "Your Videos" to say it couldn't reach Heavensgate and open nothing.

## Implementation Decisions

- The brand folder is the master: `build-icon.mjs` also writes `logo/app-icon.svg`. The desktop's `scripts/sync-brand.mjs` copies `app-icon.svg`, `icon.svg` and `gate-script.woff2` before `dev` and `build`, and the copies are committed. `tauri icon` builds the icon sizes from `app-icon.svg`.
- No `brand.css` and no Instrument Sans: the app keeps its own font and colours. Gate Script comes in only for the title's typing phase.
- The title's timing is the Front Page's, minus the delete and pause, as a pure function with Vitest tests.
- The hand-off is a small Better Auth plugin in the website, not `oneTimeToken`. That plugin hands the browser the app's own session, which would make logging out of the app also log out the browser (story 8).

## Testing Decisions

- Website: the hand-off plugin is tested through `auth.api` against PGlite, like `auth.test.ts`.
- Desktop: the hand-off call is tested in `api.rs` with mockito; the title function with Vitest.

## Out of Scope

- The Send Window's title bar wordmark stays as it is.
- Changing the Front Page or the brand's look.
