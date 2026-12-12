# HypeMap 🔥

**Know where fans fall in love with your track, and where they drop off. Before you release it.**

Team **404 Name not found** · HACKSTAGE 2026 · Challenge: *Tools for Artists & Talents*

Independent artists release music blind: no label data, no focus groups. HypeMap lets an artist upload 2–3 versions of an unreleased track (different mixes, intros or choruses). Fans listen **blind, in random order**, and tap **🔥 Love this** or **💤 Losing me** as they listen, then vote for their favourite. The artist gets:

- a **second-by-second attention map** for every version (love taps, drop taps, % still listening)
- the **winning version** (votes + completion rate)
- the **best 15-second clip** for TikTok / Reels
- **drop zones**: the parts to cut or rework

## Run it

Node 18+, no dependencies to install.

```bash
npm start            # http://localhost:3000
npm run seed         # in a second terminal: demo test with 3 tracks + 40 simulated fans
npm test             # unit tests (aggregation + AI notes)
```

**AI producer notes:** set `ANTHROPIC_API_KEY` (optional `ANTHROPIC_MODEL`) before `npm start` and the dashboard asks Claude for 3 concrete recommendations. Without a key it falls back to rule-based notes, so the demo never breaks.

## How it's built

| Path | What |
|---|---|
| `server.js` | HTTP server + JSON API, audio upload & streaming (with Range support) |
| `lib/ai.js` | Producer notes from Claude, with rule-based fallback |
| `lib/aggregate.js` | Turns raw taps into heatmaps, retention curves, best clip, drop zones, insights |
| `public/index.html` + `create.js` | Artist creates a test and uploads versions |
| `public/listen.html` + `listen.js` | Fan blind-listening experience (mobile first) |
| `public/dashboard.html` + `dashboard.js` | Artist dashboard with charts (canvas) |
| `scripts/seed-demo.js` | Synthetic tracks + simulated fans for development and demo backup |
| `data/` | `db.json` + uploaded audio (git-ignored) |

### API

| Method | Route | |
|---|---|---|
| `POST` | `/api/tests` | `{artist, title, question?, versionCount, labels[]}` → `{id, adminKey}` |
| `PUT` | `/api/tests/:id/versions/:i/audio?key=&duration=` | raw audio body |
| `GET` | `/api/tests/:id` | public, blind test info for fans |
| `POST` | `/api/tests/:id/sessions` | `{fanId, events:[{v,t,type}], reached:{v:sec}, favorite}`. One session per fan per test: `409` if this fan (id or `hm_fan` cookie) already sent one |
| `GET` | `/api/tests/:id/results?key=` | aggregated dashboard data |
| `GET` | `/api/tests/:id/ai?key=` | producer notes (Claude, cached until new fans; `&refresh=1` to force) |
| `GET` | `/api/tests/:id/stream?key=` | Server-Sent Events: `update` whenever a fan submits |
| `GET` | `/api/tests/:id/export.csv?key=` | every tap, how far each fan got (`reached`) and their vote (`favorite`), one row each |
| `GET` | `/api/health` | `{ok:true}` for the host's health check |

Pages: `/` create · `/t/:id` fan link · `/d/:id?key=…` private dashboard.

## Deploy

The app is one Node process with no dependencies. It needs a **persistent disk** for `data/` (the JSON db and uploaded audio), otherwise every redeploy wipes the tests. Set `DATA_DIR` to the mounted folder. The `Dockerfile` already uses `/data`.

**Railway** (easiest): New Project → Deploy from GitHub repo → it picks up the `Dockerfile`. Then right-click the service → *Attach volume* → mount path `/data`. Settings → Networking → *Generate domain*.

**Fly.io**:
```bash
fly launch --no-deploy --copy-config   # choose a unique app name
fly volumes create hypemap_data --size 1 --region fra
fly deploy
```

Seed the deployed app for the demo: `BASE_URL=https://your-app.example npm run seed`.

(Render's free plan has no persistent disk, so data disappears on every restart. Use it only with a paid disk.)

See [TASKS.md](TASKS.md) for who does what.
