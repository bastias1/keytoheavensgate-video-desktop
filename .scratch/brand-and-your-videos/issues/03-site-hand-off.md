# 03: The site signs a browser in from the Desktop App (website repo)

**What to build:** In `keytoheavensgate-video-web`, a small Better Auth plugin with two endpoints. `POST /api/auth/desktop/hand-off` (bearer session) returns a random single-use token that expires in a minute. `GET /api/auth/desktop/open?token=…` uses up the token, starts a new 400-day browser session for its User, sets the cookie and redirects to Your Videos. A used, expired or unknown token redirects to `/login`. Spec stories 6–8; ADR 0005.

**Status:** resolved

- [x] Hand-off without a session is refused (401)
- [x] Open with a fresh token sets a session cookie for that User and redirects to `/`
- [x] The browser session is a new one: ending the app's session leaves it working
- [x] A token works once; a second use goes to `/login`
- [x] Tests through `auth.api` against PGlite

## Comments

**2026-12-04 (Claude):** Built in the website repo on a new branch `desktop-hand-off` (ed62276), cut from `refusals-and-upload-pipeline` because `main` doesn't have that branch's auth and glossary changes yet. `src/lib/desktop-hand-off.ts` is our own small plugin, not `oneTimeToken`: that plugin's verify gives the browser the app's own session, which would break "logging out of the app leaves the browser signed in". ADR 0005 now says so. Six tests through `auth.api` against PGlite; the expiry test was checked by making the token's lifetime longer and watching it fail.
