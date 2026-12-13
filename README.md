# HypeMap 🔥

**Know where fans fall in love with your track, and where they drop off. Before you release it.**

Team **404 Name not found** · HACKSTAGE 2026 · Challenge: *Tools for Artists & Talents*

Independent artists release music blind: no label data, no focus groups. HypeMap lets an artist upload 2–3 versions of an unreleased track (different mixes, intros or choruses). Fans listen **blind, in random order**, and tap **🔥 Love this** or **💤 Losing me** as they listen, then vote for their favourite. The artist gets:

- a **second-by-second attention map** for every version (love taps, drop taps, % still listening)
- the **winning version** (votes + completion rate)
- the **best 15-second clip** for TikTok / Reels
- **drop zones**: the parts to cut or rework

## Everything in v2 (final HACKSTAGE release)

**For artists**
- **Studio**: upload 2–3 versions (drag & drop), choose who can listen (anyone with the link or followers only), make a preview expire after N listens, and pick **what fans rate** (Hook / Vocals / Production / Vibe, or nothing).
- **Profile**: photo, bio and up to 3 **genres**, which bring you to fans who like them.
- **HypeMap AI** (artists only, when logged in): an assistant on every page that explains your stats and sets things up from one sentence ("test Glass Heart, 3 versions, followers only") with a plan you approve.
- **Free tickets for loyal fans**: offer guest-list spots for your next show; fans claim them with points, or you give one by hand to your top fans.

**For fans**
- **Accounts** with a photo, a **feed** of the artists you follow, **"Artists you might like"** by genre, and ✓ Reviewed / ▶ Not finished on every preview.
- **Blind test**: tap 🔥 / 💤, Skip a version you're bored of, comment a second, rate, rank, then see which version was which.
- **Points for real reviews** (scaled by quality, never by opinion): "+20 points" after a review, progress to the nearest free ticket, and **Claim** right there.

**Under the hood**: zero dependencies, gzip + cache validation for venue Wi-Fi, a friendly 404, basic security headers, 90 tests in CI.

Demo data: `npm run seed:showcase` (5 artists, 160 fans, concerts, tickets; all simulated).

## Ratings, comments, statistics and live shows

- **Rate on criteria**: after each version, fans rate the criteria the artist chose (Hook, Vocals, Production, Vibe; default Hook + Vibe) from 1 to 5.
- **Comment a second**: 💬 pins a tag ("🪝 Hook", "🐌 Too long"…) and/or a short comment to the exact second.
- **Results for the fan**: after voting, fans see which version was which, how everyone voted and their listener type.
- **Statistics for the artist** (`lib/stats.js`, `lib/analysis.js`): each fan's ratings are standardised (z-score per fan, so harsh and generous fans count equally), means with 95% t-intervals, Welch t-test between the best and runner-up version on every criterion, χ² test on the vote split, Wilson intervals for vote shares, Bayesian average for rankings, lexicon sentiment (EN + RO) on comments.
- **HypeMap Live** (`/live`): an artist puts a QR code and a 4-digit show code on the screen at a gig. Only fans who were there can review. They rate each song (+ tags) and the night (sound, energy, setlist, crowd). The show dashboard ranks the setlist with confidence intervals and flags songs significantly above or below the rest of the set.

## Run it

Node 18+, no dependencies to install.

```bash
npm start            # http://localhost:3000
npm run seed         # in a second terminal: demo test with 3 tracks + 40 simulated fans
npm run seed:showcase  # 5 artists, 160 fans, 8 previews, 2 concerts, tickets: the app as if in use
npm test             # unit tests (aggregation + AI notes)
```

**AI producer notes:** set `ANTHROPIC_API_KEY` (optional `ANTHROPIC_MODEL`) before `npm start` and the dashboard asks Claude for 3 concrete recommendations. Without a key it falls back to rule-based notes, so the demo never breaks.

**Environment variables** (all optional; set them in Railway → Variables, never in the repo):

| Variable | What it does without it |
|---|---|
| `ANTHROPIC_API_KEY` | Dashboard producer notes come from rules ("auto") instead of Claude ("by Claude") |
| `DEEPSEEK_API_KEY` | HypeMap AI (chat + setup assistant) answers from rules and simple plans |
| `SEED_SHOWCASE=1` | No demo artists/fans are created on start |
| `DATA_DIR` | Data goes to `./data` (the Dockerfile uses `/data`, mount a volume there) |
| `LIMIT_TESTS_PER_HOUR`, `LIMIT_UPLOADS_PER_HOUR`, `LIMIT_SIGNUPS_PER_HOUR` | Defaults 10 / 40 / 5 per IP or account |

## How it's built

| Path | What |
|---|---|
| `server.js` | HTTP server + JSON API, audio upload & streaming (with Range support) |
| `lib/ai.js` | Producer notes from Claude, with rule-based fallback |
| `lib/aggregate.js` | Turns raw taps into heatmaps, retention curves, best clip, drop zones, insights |
| `public/index.html` + `create.js` | Artist creates a test and uploads versions |
| `public/listen.html` + `listen.js` | Fan blind-listening experience (mobile first) |
| `public/dashboard.html` + `dashboard.js` | Artist dashboard with charts (canvas) |
| `public/dash.css` + `public/present.js` | Dashboard layout (sections, sticky nav, two columns), motion, and the projector mode (live ranking race) |
| `public/app.css` | The artist side (studio, dashboard) in the fan pages’ look: glow, eyebrow labels, gradient primary buttons. Moves into `style.css` with the tokens from #14 |
| `public/index.html`, `login.html`, `feed.html`, `artist.html` (+ `nav.js`, `auth.js`, `feed.js`, `artist.js`, `account.css`, `landing.css`) | Landing, log in / sign up, listener feed, public artist profile with Follow, shared top nav. The server fills in link previews (`og:` tags) per track and artist |
| `public/rewards-api.js`, `studio-rewards.js` | Tickets, artist side: ticket batches, guest lists and the Top fans list with "Give ticket" (spec: `docs/rewards-spec.md`) |
| `public/nav.js`, `nav.css` | Top nav on the main pages: role-based links, fan points, profile menu |
| `public/cosmos.js`, `cosmos.css` | The Hype Field: the animated WebGL backdrop (landing at full strength with the attention line, calmer on the other pages). Tap empty space for a 🔥 bloom. Low-res, ~40 fps cap, paused when hidden, still with reduced motion, CSS fallback without WebGL |
| `public/verdict.js`, `verdict.css` | The verdict at the top of the artist dashboard: what to release and how sure we are, a step-by-step plan, six diagnostics (preference with 95% ranges, retention, peak moment, weak spot, comments, data quality) |
| `public/dash-live.js`, `dash-live.css` | Dashboard: authentic-feedback badge (untrusted reviews are left out of every number; `?all=1` shows them), "Released it?" (fans who called it get +25), live 🔥/💤 taps on the projector |
| `public/check.*`, `public/vendor/jsQR.js` | Door check: the artist scans the QR on a fan's ticket with the phone camera (the browser's QR detector, or jsQR served from our own server, Apache-2.0) or types the code; one big ✓ or ✗ |
| `public/charts.js`, `charts.css` | Interactive dashboard charts: hover card for any second (🔥, 💤, still listening, fans' words), click to play, drag to loop a part, keyboard, version toggles, and marking song sections (Intro, Verse, Chorus…) on the chart |
| `scripts/seed-demo.js` | Synthetic tracks + simulated fans for development and demo backup |
| `data/` | `db.json` + uploaded audio (git-ignored) |

### API

| Method | Route | |
|---|---|---|
| `POST` | `/api/tests` | `{artist, title, question?, versionCount, labels[]}` → `{id, adminKey}` |
| `PUT` | `/api/tests/:id/versions/:i/audio?key=&duration=` | raw audio body |
| `GET` | `/api/tests/:id` | public, blind test info for fans |
| `POST` | `/api/tests/:id/sessions` | `{fanId, events:[{v,t,type}], reached:{v:sec}, ranking:[v,…]}` (every version once, best first; `favorite` = `ranking[0]`, old clients may send only `favorite`; `400` if not a permutation). One session per fan per test: `409` if this fan (id, `hm_fan` cookie or logged-in account, on any device) already sent one. `/results` and `/stats` add per version `avgRank`, `firsts`, `rankDist`, `borda`; `/stats` adds a Friedman test. Winner: most 1st places, ties by average rank, then completion |
| `GET` | `/api/tests/:id/results?key=` | aggregated dashboard data. `&who=hitmaker\|maverick\|balanced\|new\|superfan\|genre:<key>` narrows it (and `/stats`) to one kind of listener |
| `GET` | `/api/tests/:id/ai?key=` | producer notes (Claude, cached until new fans; `&refresh=1` to force) |
| `GET` | `/api/tests/:id/stream?key=` | Server-Sent Events: `update` whenever a fan submits |
| `GET` | `/api/tests/:id/export.csv?key=` | every tap, how far each fan got (`reached`) and their vote (`favorite`), one row each |
| `GET` | `/api/tests/:id/stats?key=` | ratings per criterion (rater-corrected, 95% CI), significance tests, vote shares, comments with sentiment |
| `GET` | `/api/tests/:id/reveal?fan=` | after voting: version names, vote split, the fan's listener type |
| `DELETE` | `/api/tests/:id?key=` | delete a test with its sessions and audio |
| `POST` | `/api/concerts` | `{artist, venue, date?, setlist}` → `{id, adminKey, code}` |
| `GET` | `/api/concerts/:id` | public show info (never the code) |
| `POST` | `/api/concerts/:id/reviews` | `{fanId, code, songs:{i:{score,tags}}, criteria, comment}`. `403` wrong code, `409` already reviewed |
| `GET` | `/api/concerts/:id/results?key=` | setlist ranking, verdicts, show criteria, comments |
| | `/api/auth/*`, `/api/me`, `/api/artists`, `/api/feed`, `/api/me/previews`, `PATCH /api/tests/:id`, `POST /api/tests/:id/start` | accounts, follows, feed and expiring previews: see [docs/accounts-spec.md](docs/accounts-spec.md). Demo accounts from the seed: `artist@demo.hm` / `fan@demo.hm`, password `demo1234` |
| `GET` | `/api/tests/:id/listeners` | owner only: followers who listened (by name), other listeners as counts |
| `GET` | `/api/tests/:id/audience` | artist only: who's listening ([lib/listeners.js](lib/listeners.js)): hitmakers / mavericks / balanced / new ears from each listener's record on other previews, genre ears, the hit forecast (votes weighted by record), how each genre's listeners vote, voices to watch |
| `PUT` | `/api/tests/:id/genres?key=` | `{genres: [...]}` up to 3 for this preview (`[]` = use the artist's profile genres). Also `genres` on create and PATCH |
| `GET` | `/qr.svg?data=` | QR code as SVG, generated on our server (`lib/qr.js`, no outside service) |
| | limits | 10 tests, 40 uploads and 5 sign-ups per hour per IP/account (`429`), 100 MB audio per test (`413`); env `LIMIT_*_PER_HOUR`, `MAX_TEST_MB`. Ready / viewer state / `/api/me` details in the spec |
| | `/api/me/points`, `/api/rewards`, `/api/me/rewards`, `/api/rewards/:id/claim`, `/api/me/vouchers`, `/api/me/fans`, `/api/rewards/:id/give`, `/api/vouchers/:code/redeem`, `/revoke` and `/cancel`, `/api/tests/:id/tap` (live), `/api/tests/:id/release`, `/api/me/news`, `/api/me/concerts` | points for serious reviews (scaled by a quality score), free-ticket batches, tickets given by hand to top fans, guest lists: see [docs/rewards-spec.md](docs/rewards-spec.md). Demo: `fan@demo.hm` has 85 points, the ticket costs 100 |
| `POST` | `/api/assistant/plans` · `GET /api/assistant/plans/:id` · `POST …/apply` · `POST …/discard` | **AI setup assistant** (artists): a prompt becomes a proposed plan (new preview, preview changes, show, ticket offer, bio) that the artist reviews on `/assistant` and applies. Uses DeepSeek when `DEEPSEEK_API_KEY` is set (model `DEEPSEEK_MODEL`, default `deepseek-flash`), otherwise a rule-based plan. Every action is validated on the server; 20 plans/hour per account |
| `POST /api/assistant/chat` | HypeMap AI pop-up, logged-in artists only (401 for visitors, 403 for fans): `{conversationId?, message, page}` (no id = a new conversation) or `{conversationId, retry: true}` → streamed NDJSON `conversation` / `delta` / `replaced` / `plan` / `next` / `done`. Setup requests come back as draft plans (Apply on the card). **One live plan per conversation:** a new plan replaces the drafts before it, so nothing is created twice. A preview has 2–3 versions with one private name each (more is capped, with a warning); a plan with a missing title or setlist can't be applied, and Apply is all or nothing. The model sees only the user's own data. The old `{messages}` body still works, without storing. `LIMIT_AI_CHAT_PER_HOUR` (60). |
| `GET /api/assistant/conversations` · `GET`/`DELETE /api/assistant/conversations/:id` | the artist's own conversations ([lib/conversations.js](lib/conversations.js)), stored on the server so the pop-up picks up on any device: newest first, 30 per account, 120 messages each; opened with each plan as it is now. Nobody else can see them (404). |
| `GET` | `/api/health` | `{ok:true}` for the host's health check |

Pages: `/` create · `/t/:id` fan link · `/d/:id?key=…` private dashboard · `/live` create a show · `/c/:id` fan review of a show · `/cd/:id?key=…` show dashboard.

**Statistics are only for the artist.** `results`, `stats`, `ai`, `stream`, `export.csv`, `listeners` and a show's `results` need the artist who owns it, logged in: 401 for visitors, 403 for everyone else (fans included, even with the `?key=` link). A preview made without an account still opens with its key, but never for a fan account. After voting, fans see only their own review (`/reveal`): no vote shares, crowd ranking or counts.

## Deploy

**Live:** https://404-project-production.up.railway.app (Railway, persistent volume at `/data`). Railway is not connected to the GitHub org, so a merge into `main` does not deploy by itself: in Railway → service → Settings → Source, click *Check for updates* → *Update*.

The app is one Node process with no dependencies. It needs a **persistent disk** for `data/` (the JSON db and uploaded audio), otherwise every redeploy wipes the tests. Set `DATA_DIR` to the mounted folder. The `Dockerfile` already uses `/data`.

**Railway** (easiest): New Project → Deploy from GitHub repo → it picks up the `Dockerfile`. Then right-click the service → *Attach volume* → mount path `/data`. Settings → Networking → *Generate domain*.

**Fly.io**:
```bash
fly launch --no-deploy --copy-config   # choose a unique app name
fly volumes create hypemap_data --size 1 --region fra
fly deploy
```

Seed the deployed app for the demo: `BASE_URL=https://your-app.example npm run seed`.

**Showcase data on the deploy:** set the variable `SEED_SHOWCASE=1` on the service (Railway → Variables) and redeploy. On start the server runs `scripts/seed-showcase.js` against itself once: 5 invented artists (`nora@demo.hm`, `kairo@demo.hm`, `mira@demo.hm`, `lanterns@demo.hm`, `ozon@demo.hm`), 160 listeners (`fan001@demo.hm` … `fan160@demo.hm`), all with password `demo1234`. It skips itself when the data is already there, so you can leave the variable on. Every artist, fan and review is simulated: present it as demo data.

(Render's free plan has no persistent disk, so data disappears on every restart. Use it only with a paid disk.)

See [TASKS.md](TASKS.md) for who does what.
