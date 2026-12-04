# 03: The site signs a browser in from the Desktop App (website repo)

**What to build:** In `keytoheavensgate-video-web`, a small Better Auth plugin with two endpoints. `POST /api/auth/desktop/hand-off` (bearer session) returns a random single-use token that expires in a minute. `GET /api/auth/desktop/open?token=…` uses up the token, starts a new 400-day browser session for its User, sets the cookie and redirects to Your Videos. A used, expired or unknown token redirects to `/login`. Spec stories 6–8; ADR 0005.

**Status:** ready-for-agent

- [ ] Hand-off without a session is refused (401)
- [ ] Open with a fresh token sets a session cookie for that User and redirects to `/`
- [ ] The browser session is a new one: ending the app's session leaves it working
- [ ] A token works once; a second use goes to `/login`
- [ ] Tests through `auth.api` against PGlite
