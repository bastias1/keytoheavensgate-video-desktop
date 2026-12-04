# Builds the installer and uploads it to R2 as desktop/Heavensgate-Setup-<version>.exe. Each release gets its own name
# because the CDN and browsers cache the download: a new installer under an old name could be served stale.
# The upload uses the site repository's `npm run r2` and its .env.local (R2_* variables); -Site is that repository.
param([string]$Site = (Join-Path $PSScriptRoot "..\keytoheavensgate-video-web"))
$ErrorActionPreference = "Stop"
# A release must talk to the real site, not the one a dev build was pointed at.
if ($env:HEAVENSGATE_SITE_URL) { throw "Unset HEAVENSGATE_SITE_URL ($env:HEAVENSGATE_SITE_URL) before releasing." }

Push-Location $PSScriptRoot
try {
  npm run tauri build
  if ($LASTEXITCODE) { throw "The build failed." }
  $version = (Select-String -Path src-tauri/Cargo.toml -Pattern '^version = "(.+)"').Matches[0].Groups[1].Value
  $installer = Get-Item "src-tauri/target/release/bundle/nsis/keytoheavensgate_${version}_x64-setup.exe"
} finally {
  Pop-Location
}

Push-Location $Site
try {
  npm run r2 -- put $installer.FullName "desktop/Heavensgate-Setup-$version.exe"
  if ($LASTEXITCODE) { throw "The upload failed." }
  Write-Host "Now set LATEST_DESKTOP_APP_VERSION to `"$version`" in the site's src/lib/desktop.ts and deploy the site."
} finally {
  Pop-Location
}
