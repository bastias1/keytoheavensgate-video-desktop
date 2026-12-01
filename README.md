# Heavensgate Desktop App

The Windows app that adds **Send to Heavensgate** to the right-click menu. Its vocabulary, decisions and spec are in the site's repository, [bastias1/keytoheavensgate-videos](https://github.com/bastias1/keytoheavensgate-videos): `GLOSSARY.md`, `docs/adr/0003-desktop-app-checks-and-remuxes-on-the-users-pc.md` and `.scratch/desktop-app/`.

It shares no code with the site: `src/globals.css`, `src/lib/upload-check.ts` and the thumbnail code are copies, and drift is accepted. It talks to the site only through the upload API, which refuses app versions below the site's `MIN_DESKTOP_APP_VERSION`.

## Develop

Needs Node, Rust (`rustup`, MSVC toolchain) and the Visual Studio C++ Build Tools.

```powershell
npm install
npm run tauri dev
```

The app talks to `https://videos.keytoheavensgate.me`. To point a build at another site, set `HEAVENSGATE_SITE_URL` before building, e.g. `$env:HEAVENSGATE_SITE_URL = "http://localhost:3000"` for the site's `npm run dev`.

- `cargo test` (in `src-tauri/`) runs the Rust tests against a mock site.
- `src/globals.css` is a copy of the site's; refresh it by copying again. UI components come from shadcn/ui (`npx shadcn@latest add <name>`) with the site's `components.json` settings.
- Every request sends `X-Desktop-App-Version` (the `version` in `src-tauri/Cargo.toml`). Bump it with each release, and raise the site's `MIN_DESKTOP_APP_VERSION` when a release breaks the API.

## Release

1. Bump `version` in `src-tauri/Cargo.toml` (and `package.json`).
2. If this release breaks the upload API, raise `MIN_DESKTOP_APP_VERSION` in the site's `src/lib/desktop.ts` to this version, and deploy the site after the installer is up.
3. From this folder, with the site's repository checked out next to it (`..\keytoheavensgate-video-web`) and its `.env.local` holding the production `R2_*` variables and `MEDIA_URL`:

   ```powershell
   ./release.ps1
   ```

   It builds the installer and uploads it to R2 as `desktop/Heavensgate-Setup.exe`, which the Settings page links. Pass `-Site <path>` if the site's repository is somewhere else.
