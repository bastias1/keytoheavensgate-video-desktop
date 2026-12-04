# 01: The app icon is the Heavensgate logo

**What to build:** The brand's `build-icon.mjs` also writes `logo/app-icon.svg`: the logo in white on an ink (`#1f2a33`) rounded square. The desktop gets `scripts/sync-brand.mjs` (run before `dev` and `build`, like the Front Page's), copying `app-icon.svg`, `icon.svg` and `gate-script.woff2`. Every size in `src-tauri/icons/` is rebuilt from `app-icon.svg` with `tauri icon`. Spec stories 1–2.

**Status:** ready-for-human

- [x] `build-icon.mjs` writes `logo/app-icon.svg`; STYLE.md lists it
- [x] The desktop's `sync-brand` copies the three files and does nothing with no brand folder beside the repo
- [x] `src-tauri/icons/` rebuilt from `app-icon.svg`
- [ ] Manual: the installed app shows the logo in the taskbar on a light and a dark theme

## Comments

**2026-12-04 (Claude):** Built. The brand's `build-icon.mjs` writes `logo/app-icon.svg` (the logo at 75% on a 112px-radius ink square); the other three logo files came out byte-identical. `tauri icon` rebuilt every size; I deleted the Android, iOS and 64x64 outputs it also wrote, since the config doesn't use them. Checked the 256 and 32 px PNGs by eye. Left for a human: the Manual line, which needs an installed build.
