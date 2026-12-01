# Heavensgate Desktop App

The Windows app that adds **Send to Heavensgate** to the right-click menu (see `GLOSSARY.md`, ADR 0003 and `.scratch/desktop-app/spec.md` at the repository root).

It lives here for now and will move to its own repository, so keep it standalone: its own `package.json`, lockfile and configs, and nothing imported from the site's `src/`. Copy what it needs instead. The site's TypeScript, ESLint and Vitest configs ignore this folder.
