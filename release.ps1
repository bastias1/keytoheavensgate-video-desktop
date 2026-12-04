# Builds the installer and uploads it to R2 as desktop/Heavensgate-Setup.exe, the Settings page's download.
# The upload uses the site repository's `npm run r2` and its .env.local (R2_* variables); -Site is that repository.
param([string]$Site = (Join-Path $PSScriptRoot "..\keytoheavensgate-video-web"))
$ErrorActionPreference = "Stop"
# A release must talk to the real site, not the one a dev build was pointed at.
if ($env:HEAVENSGATE_SITE_URL) { throw "Unset HEAVENSGATE_SITE_URL ($env:HEAVENSGATE_SITE_URL) before releasing." }

Push-Location $PSScriptRoot
try {
  npm run tauri build
  if ($LASTEXITCODE) { throw "The build failed." }
  # Named after the version in src-tauri/Cargo.toml, e.g. keytoheavensgate_0.1.0_x64-setup.exe.
  $installer = Get-ChildItem src-tauri/target/release/bundle/nsis/*-setup.exe | Sort-Object LastWriteTime | Select-Object -Last 1
} finally {
  Pop-Location
}

Push-Location $Site
try {
  npm run r2 -- put $installer.FullName desktop/Heavensgate-Setup.exe
  if ($LASTEXITCODE) { throw "The upload failed." }
} finally {
  Pop-Location
}
