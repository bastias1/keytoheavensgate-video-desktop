<p align="center">
  <img src="docs/images/banner.png" alt="keytoheavensgate Desktop — Right-click videos, straight into Discord." width="100%" />
</p>

<p align="center">
  The companion Windows Desktop App for <a href="https://github.com/bastias1/keytoheavensgate-videos">keytoheavensgate Videos</a> — adds <strong>Send to keytoheavensgate</strong> to the Windows right-click menu to remux, validate, and upload Videos straight into Discord.
</p>

---

## Overview

Heavensgate Desktop brings one-click Video sharing directly into Windows File Explorer without opening a browser or waiting on server-side transcoding.

- **Windows right-click integration:** The per-user installer registers **Send to keytoheavensgate** on `.mp4` and `.mkv` files (supporting selections of 15+ files at once via single-instance forwarding).
- **Automatic `.mkv` remuxing:** OBS `.mkv` recordings are rewrapped locally into temporary `.mp4` files using a pinned, SHA-256-verified FFmpeg build (`-c copy -movflags +faststart`, downloaded once on demand) with zero re-encoding.
- **Local Discord-ready validation:** Before uploading, the app fetches live **Upload Limits** from `/api/desktop/limits` and inspects MP4 headers locally with `mp4box` over byte ranges to verify H.264 video, AAC audio, dimensions (64–3840 px), and size.
- **Direct-to-R2 streaming & clipboard hand-off:** Thumbnails are captured locally, Videos stream straight to Cloudflare R2 via presigned URLs, every **Share Link** is copied to your clipboard with a Windows notification, and **Your Videos** opens in your browser already signed in.

---

## Functionality & Screenshots

### Send Window & Right-Click Uploads

Right-clicking one or more `.mp4` or `.mkv` files and choosing **Send to keytoheavensgate** opens the compact, always-on-top **Send Window** anchored just above the taskbar on the monitor under your cursor. It processes **Picked Files** one at a time—remuxing `.mkv` clips locally, streaming straight to Cloudflare R2 with live MB and percentage progress—then copies every **Share Link** to your clipboard, shows a Windows notification, and closes automatically once all files finish.

<p align="center">
  <img src="docs/images/send-window.png" alt="Send Window remuxing an OBS MKV file locally and streaming directly to Cloudflare R2" width="100%" />
</p>

### Local Validation & Error Reporting

Every file is checked locally against the site's current **Upload Limits** before any video bytes leave your PC. If a recording uses an unsupported codec (such as HEVC) or exceeds the limits, the **Send Window** skips it, finishes uploading and copying Share Links for every valid Video in the batch, and stays open with actionable OBS guidance explaining how to fix the recording settings.

<p align="center">
  <img src="docs/images/validation.png" alt="Send Window reporting a local mp4box codec validation error for an HEVC clip" width="100%" />
</p>

### Account Window & Browser Hand-off

Launching **keytoheavensgate** from the Start menu opens the **Account Window** (`440×600`), displaying the Heavensgate logo and Gate Script heading:

- **Sign in:** Uses the same invite-only username and password flow as the web service. When **Remember me** is checked, only the session bearer token (never your password) is saved to Windows Credential Manager.
- **Signed in:** Displays your active account with a one-click **Your Videos** button that exchanges your session for a short-lived, single-use hand-off token so your default browser opens **Your Videos** already signed in.

<p align="center">
  <img src="docs/images/account-window.png" alt="Account Window showing the sign-in form and the signed-in view with Your Videos browser hand-off" width="100%" />
</p>

### Companion Web Service

The Desktop App talks directly to the private web service ([`bastias1/keytoheavensgate-videos`](https://github.com/bastias1/keytoheavensgate-videos)) hosted at `https://videos.keytoheavensgate.me`:

- Authenticates via Better Auth bearer tokens and exchanges sessions for one-time browser hand-off tokens.
- Fetches current **Upload Limits** (`/api/desktop/limits`) and requests presigned Cloudflare R2 upload URLs (`/api/desktop/start` and `/api/desktop/confirm`).
- Sends `X-Desktop-App-Version` on every request so the site can enforce `MIN_DESKTOP_APP_VERSION` across releases.

---

## Tech Stack & Architecture

| Layer | Technology |
| --- | --- |
| Desktop Runtime | [Tauri 2](https://v2.tauri.app) (Rust, WebView2, `tauri-plugin-single-instance`, scoped asset protocol) |
| Frontend | React 19, TypeScript, [Vite](https://vite.dev), Vitest |
| Styling & UI | Tailwind CSS v4, [shadcn/ui](https://ui.shadcn.com) (Base UI), Lucide icons, Gate Script display font |
| Local Media Pipeline | `mp4box` byte-range MP4 inspection, `<video>`/`<canvas>` JPEG thumbnails, pinned FFmpeg 6.1.1 (`sha2` SHA-256 verified) |
| OS Integration & Auth | Windows Credential Manager (`keyring`), NSIS per-user right-click menu hooks, `tauri-plugin-clipboard-manager`, `tauri-plugin-notification` |
| Networking & Storage | `reqwest` + `tokio` streamed `PUT` directly to [Cloudflare R2](https://developers.cloudflare.com/r2/) via presigned URLs |

### Architecture Notes

- **Scoped file access:** Tauri's asset protocol starts with an empty scope; Rust explicitly allows only the **Picked Files** passed from the right-click menu (and any temporary `.mp4` created during remuxing), cleaning up temporary remuxes after each file and on app exit.
- **Standalone repository:** The Desktop App shares no build dependencies with the web service (`src/globals.css`, `src/lib/upload-check.ts`, and thumbnail capture are self-contained copies).
- **Vocabulary & ADRs:**
  - [GLOSSARY.md](GLOSSARY.md) — Desktop App terms (**Picked Files**, **Upload Limits**, **Send Window**, **Account Window**).
  - [`bastias1/keytoheavensgate-videos`](https://github.com/bastias1/keytoheavensgate-videos) — Companion web service repository, shared `GLOSSARY.md`, and Architecture Decision Records ([ADR 0003](https://github.com/bastias1/keytoheavensgate-videos/blob/main/docs/adr/0003-desktop-app-checks-and-remuxes-on-the-users-pc.md) local checks & remuxing, [ADR 0005](https://github.com/bastias1/keytoheavensgate-videos/blob/main/docs/adr/0005-desktop-app-signs-the-browser-in-with-a-one-time-token.md) one-time browser hand-off, [ADR 0006](https://github.com/bastias1/keytoheavensgate-videos/blob/main/docs/adr/0006-desktop-app-asks-the-site-for-the-upload-limits.md) dynamic Upload Limits).

---

## Local Development & Release

### Develop

Requires Node.js, Rust (`rustup` with the MSVC toolchain), and the Visual Studio C++ Build Tools.

```powershell
npm install
npm run tauri dev
```

By default, the app talks to `https://videos.keytoheavensgate.me`. To target a local instance of the site, set `HEAVENSGATE_SITE_URL` before building (for example, `$env:HEAVENSGATE_SITE_URL = "http://localhost:3000"`).

- **Tests:** Run `npm test` for frontend Vitest suites and `cargo test` inside `src-tauri/` for Rust tests against a mock site (`mockito`).
- **Brand sync:** The logo, app icon, and Gate Script font come from the sibling `keytoheavensgate-brand` folder via `npm run sync-brand` (runs automatically before `dev` and `build`). After `app-icon.svg` changes, rebuild icon sizes with `npx tauri icon src-tauri/icons/app-icon.svg` and remove the generated `android/`, `ios/`, and `64x64.png` files.
- **UI & styling:** `src/globals.css` mirrors the web app's theme; UI primitives come from shadcn/ui (`npx shadcn@latest add <name>`).
- **API versioning:** Every request sends `X-Desktop-App-Version` from `src-tauri/Cargo.toml`.

### Release

1. Bump `version` in `src-tauri/Cargo.toml` and `package.json` (each release needs a fresh version so the installer URL is never served stale from CDN or browser cache).
2. With the companion site checked out beside this repo (`..\keytoheavensgate-video-web`) and its `.env.local` holding production `R2_*` credentials and `MEDIA_URL`, run:

   ```powershell
   ./release.ps1
   ```

   This builds the NSIS installer and uploads it to R2 as `desktop/Heavensgate-Setup-<version>.exe` (pass `-Site <path>` if the web repo lives elsewhere).
3. In [`bastias1/keytoheavensgate-videos`](https://github.com/bastias1/keytoheavensgate-videos) (`src/lib/desktop.ts`), update `LATEST_DESKTOP_APP_VERSION` (and `MIN_DESKTOP_APP_VERSION` if breaking API changes were introduced) and deploy the site once the installer is live.
