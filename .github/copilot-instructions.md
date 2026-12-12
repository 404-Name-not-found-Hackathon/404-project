# Instructions for GitHub Copilot in this repo

Full team rules: `CLAUDE.md` at the repo root (same rules for every AI assistant). Shared contract for accounts, follows and expiring previews: `docs/accounts-spec.md`. The short version:

## Project
HypeMap: artists upload 2–3 versions of an unreleased track; fans listen blind, tap 🔥 / 💤, rate and comment; the artist gets an attention heatmap, statistics and producer notes. Plain Node.js server (`server.js`) with a JSON file database (`data/db.json`), plain HTML/CSS/JS pages in `public/`.

## Hard rules
- **Zero dependencies.** Never suggest `npm install`, frameworks (React, Express, Tailwind…), CDNs or build tools. Use Node 18+ built-ins on the server and vanilla HTML/CSS/JS in the browser.
- **No outside services at runtime** (no QR APIs, no font or chart CDNs). Everything must work on bad venue Wi-Fi.
- **Mobile first.** Every page must work at 360–390 px wide with no horizontal scroll, tap targets at least 44 px, body text at least 16 px. Then 768 and 1280 px.
- Use the CSS variables at the top of `public/style.css` for colors, spacing and radius. Don't hard-code new colors.
- Escape user text before inserting it into HTML (use the `esc()` helper in page scripts). Prefer `textContent` over `innerHTML`.
- Don't change the API shapes in `docs/accounts-spec.md` from the frontend. Until the backend is merged, use a local `MOCK` object that matches the spec.
- Keep the existing demo working: `npm start` and `npm run seed`.

## Files owned by @CatalinMnd (fan pages and design)
`public/style.css`, `public/fan.css`, `public/listen.*`, `public/index.html`, `public/create.js`, and the new pages `/signup`, `/login`, `/feed`, `/a/:id`. Avoid editing `server.js`, `lib/`, `public/dashboard.*`, `public/stats.*` (other owners); if needed, keep the change minimal and say so in the PR.

## Workflow
Branch from `origin/main`, never commit to `main`, run `npm test`, check the page at 390 px and desktop, open a PR that says `Part of #N` or `Closes #N`.
