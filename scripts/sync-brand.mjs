// Copies the brand files this app loads from the brand folder, their master, into place. Runs before dev and build;
// with no brand folder beside this repo (a CI build) it does nothing and the committed copies are used.
// After app-icon.svg changes, rebuild the icon sizes: npx tauri icon src-tauri/icons/app-icon.svg
// Run: node scripts/sync-brand.mjs
import { copyFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const brand = fileURLToPath(new URL("../../keytoheavensgate-brand/", import.meta.url));
const root = fileURLToPath(new URL("../", import.meta.url));
/** in the brand folder → in this app */
const FILES = {
  "logo/app-icon.svg": "src-tauri/icons/app-icon.svg",
  "logo/icon.svg": "public/icon.svg",
  "fonts/gate-script.woff2": "public/fonts/gate-script.woff2",
};

if (!existsSync(brand)) {
  console.log("sync-brand: no brand folder beside this repo, using the committed copies");
  process.exit(0);
}
for (const [from, to] of Object.entries(FILES)) copyFileSync(join(brand, from), join(root, to));
console.log(`sync-brand: ${Object.keys(FILES).length} files from ${brand}`);
