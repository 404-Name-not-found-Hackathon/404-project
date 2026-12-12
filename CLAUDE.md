# HypeMap: guide for Claude and for the team

Read this first. It applies to every teammate and to every Claude session working on this repo.

## What this is
HypeMap, team **404 Name not found**, HACKSTAGE 2026 (Tools for Artists & Talents). Artists upload 2–3 versions of an unreleased track, fans listen blind and tap 🔥 / 💤, rate and comment, and the artist gets a second-by-second attention map, statistics and producer notes. Also **HypeMap Live** for concert reviews. Details: `README.md`.

## Who owns what
| Area | Owner | Files |
|---|---|---|
| Backend, data, deploy, auth | @duxv | `server.js`, `lib/`, `test/`, `Dockerfile`, `fly.toml` |
| Fan pages, design system, responsive layout | @CatalinMnd | `public/style.css`, `public/fan.css`, `public/listen.*`, `public/index.html`, `public/create.js`, new account pages |
| Artist dashboard, artist studio, pitch | @xnabber | `public/dashboard.*`, `public/stats.*`, `public/concert-dashboard.*`, `docs/` |

Work items are **GitHub issues**, one owner each. Before starting, read your open issues. Don't start something that has no issue: open one first.
Shared contract for accounts, follows and expiring previews: **`docs/accounts-spec.md`**. If you need to change it, change the spec in the same PR and tag the other two.

## Rules
1. **Never push to `main`.** Branch from the latest `main` (`git fetch && git checkout -b <short-name> origin/main`), open a PR, and link the issue (`Part of #N` or `Closes #N`).
2. **Small PRs, merged often.** Before opening a PR, merge the latest `main` into your branch and fix conflicts yourself. In conflicts keep both sides unless one is clearly obsolete.
3. **Stay in your files.** If you must touch someone else's file, keep the change minimal and mention them in the PR.
4. **Zero dependencies.** No `npm install`, no frameworks, no build step. Plain Node (18+) on the server, plain HTML/CSS/JS in `public/`. No CDNs or outside services at runtime (venue Wi-Fi is unreliable and private links must not leak): generate QR codes, charts and everything else locally.
5. **Don't break the demo.** `npm start` + `npm run seed` must always work. Anything new must degrade gracefully (like the AI notes fall back to rules without an API key).
6. **Tests pass before every PR:** `npm test`. Add tests for new server logic in `test/`.
7. **Check pages on a phone width (390px) and desktop** before a PR. No horizontal scrolling, no console errors.
8. **Secrets** (`ANTHROPIC_API_KEY`, passwords) never go in the repo. Use `fly secrets set`.
9. **Security basics:** escape any user text before putting it in HTML (`esc()` in the page scripts), validate every request body on the server, never trust ids from the client for permissions.

## Commands
```bash
npm start          # http://localhost:3000
npm run seed       # demo data; prints fan + dashboard links (run while the server is up)
npm test           # all tests
```
Data lives in `data/db.json` + `data/uploads/` (git-ignored). Delete `data/` for a clean start.

## Code map
- `server.js`: one HTTP server, routes in `handle()`. JSON "database" `db` saved with `save()`. New collections: add them next to `db.concerts = db.concerts || {}` so old data files keep working.
- `lib/aggregate.js` taps → heatmaps · `lib/stats.js`, `lib/analysis.js` statistics · `lib/ai.js` producer notes (Claude) · `lib/concert.js` live shows.
- `public/`: one HTML + one JS per page. Shared look in `public/style.css` (CSS variables at the top).

## For Claude sessions
- Start by reading this file, `README.md`, `docs/accounts-spec.md` and the issue you're working on. Ask the person which issue if it's unclear.
- Work on the person's own branch, in the files they own (table above).
- Report what you changed, how you tested it and anything left undone. Tick finished items in the issue checklist.
- Don't merge PRs, don't change other people's issues, and don't push to `main` unless the person explicitly asks.
