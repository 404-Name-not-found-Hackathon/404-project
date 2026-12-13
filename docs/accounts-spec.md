# Spec: accounts, follows, feed and expiring previews

The shared contract for issues #13 (backend), #14 (design + listener pages) and #15 (artist studio). Build against this so the three parts fit together. Change it only in a PR that tags the other two.

## The idea in one paragraph
Artists and listeners have accounts. Listeners **follow** artists. When an artist publishes a **preview** (a test with 2–3 versions of an unreleased track), it shows up in the feed of their followers. A preview **expires after N listens** chosen by the artist (for example 50): after that nobody new can hear it and the audio is no longer served. It makes previews exclusive ("only the first 50 fans hear it") and keeps unreleased music from leaking. Anonymous fan links (`/t/:id`) keep working as today unless the artist limits the preview to followers.

## Data (in `db`, saved in `data/db.json`)
```js
db.users = {
  [userId]: { id, role: 'artist' | 'listener', email, name, bio: '',
              passwordHash, passwordSalt, createdAt }      // email stored lowercased, unique
}
db.authSessions = { [token]: { userId, expiresAt } }      // token = 32 random bytes, base64url
db.follows = { [listenerId]: [artistId, ...] }

// existing db.tests[id] gets new optional fields (old tests: all null / defaults)
test.ownerId      // artist userId, null for tests made without an account
test.visibility   // 'link' (anyone with /t/:id, default) | 'followers' (logged-in followers only)
test.maxListens   // number 1..10000, or null = never expires
test.listens      // [{ fanKey, at }]  one entry per distinct listener who STARTED the preview
test.publishedAt
```
A **listen** = a distinct listener starting the preview (`fanKey` = `u:<userId>` when logged in, else `f:<fanId>`). The same person starting again doesn't count twice. Someone who already started can finish even if the limit is reached meanwhile.

**Expired** = `maxListens != null && listens.length >= maxListens`.

## Auth
- Passwords: `crypto.scrypt` with a 16-byte random salt, compare with `crypto.timingSafeEqual`. Minimum 8 characters.
- Session cookie `hm_session`: `HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`, plus `Secure` when the request came over HTTPS (`x-forwarded-proto: https` on Fly).
- Login rate limit: max 10 failed attempts per email per 15 minutes → `429`.
- Never return `passwordHash`, `passwordSalt` or `email` of other users.
- Statistics (results, stats, AI notes, live stream, CSV, listeners) are only for the artist: a preview with an owner opens only for that artist, logged in; the `?key=` link alone is not enough, and a fan account never gets in (403). Previews made without an account still open with `?key=adminKey`, but not for a fan account. Actions like uploading audio keep accepting the key.

## API
| Method | Route | Body / result |
|---|---|---|
| `POST` | `/api/auth/register` | `{email, password, name, role}` → `201 {user}` + cookie. `409` email taken |
| `POST` | `/api/auth/login` | `{email, password}` → `{user}` + cookie. `401` wrong, `429` too many |
| `POST` | `/api/auth/logout` | clears cookie |
| `GET` | `/api/me` | `{user}` or `401`. User = `{id, role, name, bio}` (+ `email` for yourself) |
| `PATCH` | `/api/me` | `{name?, bio?}` |
| `GET` | `/api/artists?q=` | `[{id, name, bio, followers, previews}]`, search by name, max 20 |
| `GET` | `/api/artists/:id` | `{artist, followers, following: bool, previews: [preview]}` (only previews you can see) |
| `POST` / `DELETE` | `/api/artists/:id/follow` | listener only → `{following, followers}` |
| `GET` | `/api/feed` | listener: `[preview]` from followed artists, newest first, not expired ones first, plus `heard: bool` |
| `GET` | `/api/me/previews` | artist: their tests with `dashboardUrl`, `listens`, `maxListens`, `expired`, `sessions` |
| `POST` | `/api/tests` | as today; when logged in as artist also sets `ownerId`, and accepts `visibility`, `maxListens` |
| `PATCH` | `/api/tests/:id` | owner only: `{maxListens?, visibility?, title?}` (raising the limit re-opens an expired preview) |
| `POST` | `/api/tests/:id/start` | fan starts listening → `{listensLeft, audio: [urls]}` or `403` (followers only), `410` expired |
| `GET` | `/api/tests/:id/listeners` | owner only → `{total, followers: [{id, name, at}], otherAccounts, anonymous, followersTotal}`. Only followers are named; everyone else is a count |

`preview` = `{id, title, artistId, artistName, versions: n, listens, maxListens, listensLeft, expired, visibility, publishedAt}`.

## Audio protection
Today `/audio/<file>` is public forever. For previews with an owner:
- `/api/tests/:id/start` returns per-listener audio urls with a signed token: `/audio/<file>?t=<hmac(file + fanKey + expiry)>` valid ~2 hours (HMAC with a server secret `AUDIO_SECRET`, generated and saved in `data/` if not set).
- `/audio/<file>` without a valid token → `403` for owned tests; `410` once the preview is expired, except for the owner.
- Old tests without `ownerId` keep the current behaviour, so the seed and existing links still work.

## Pages
| Path | Who | Owner |
|---|---|---|
| `/signup`, `/login` | everyone; role picker (I make music / I listen) | @CatalinMnd |
| `/feed` | listener home: previews from followed artists, "N listens left" badge, expired ones greyed | @CatalinMnd |
| `/a/:id` | artist profile: name, bio, followers, Follow button, previews | @CatalinMnd |
| `/t/:id` | existing listen page: calls `/start` first; shows "This preview has expired" or "Followers only, log in" | @CatalinMnd |
| `/studio` | artist home: my previews with listens meter, create new (with expiry + visibility), edit limit, dashboard links | @xnabber |
| top nav on every page | logo, Feed/Studio, profile, log out; collapses on phones | @CatalinMnd |

## Seed (`npm run seed`)
Adds demo accounts, all with password `demo1234`: `artist@demo.hm` (owns the demo previews, one with `maxListens: 50`, one already expired), `fan@demo.hm` (follows the artist). Prints them.

## Voting: ranking and one vote per account (#21, #22)
- `POST /api/tests/:id/sessions` accepts `ranking: [v, ...]`: every version index exactly once, best first (`400` otherwise). The server sets `favorite = ranking[0]`; old clients that send only `favorite` still work.
- Logged in: the session stores `userId`, and a second session from the same account gets `409 {duplicate: true}` from any device or `fanId`. `GET /api/tests/:id` returns `alreadyVoted: true` for that account everywhere. Anonymous fans: one per `fanId` / `hm_fan` cookie, as before.
- `/results` and `/stats`, per version: `avgRank` (1 = best, from full rankings), `firsts` (times ranked 1st, = votes), `rankDist` (count at each place), `borda` (n−1 points for 1st … 0 for last). `/stats.ranking.friedman` tests whether the order could be chance.
- Winner: most 1st places; ties broken by the better average rank, then by completion.
- `/reveal` adds `myRanking` (the fan's order; `[favorite]` for old sessions) and `crowdRanking` (version indexes by average place), and `avgRank` / `firsts` on each version.

## Ready previews, viewer state, limits (#25)
- A preview is **ready** only when every version has its audio. Until then it is left out of `/api/feed`, `/api/artists`, `/api/artists/:id` and the counts, and `POST /api/tests/:id/start` returns `409 {notReady: true}`. `previewJson` (feed, profile, `/api/me/previews`) has `ready`, so the studio can show "Upload incomplete".
- `GET /api/tests/:id[?fan=<fanId>]` tells the page what will happen before play: `visibility`, `expired`, `ready`, `canListen` and `reason` (`not-ready` / `login` / `not-following` / `expired` / `null`) for the current viewer (account cookie, or `?fan=` / `hm_fan` cookie). A viewer who already started can still listen after expiry, and the owner always can.
- `GET /api/me` returns `200 {user: null}` when logged out (no red 401 in the console). `PATCH /api/me` still needs a login (`401`).
- Signed audio links last about 2 h. When one fails, the page calls `POST /api/tests/:id/start` again: for someone who already started it is free (no new listen, works even after expiry) and returns fresh links. `listen.js` does this on the audio `error` event and resumes at the same second.
- Abuse limits per client IP (the last `X-Forwarded-For` entry) and per account: 10 new tests, 40 uploads and 5 sign-ups per hour (`429 {rateLimited: true}`), and at most 100 MB of audio per test (`413`). Override with `LIMIT_TESTS_PER_HOUR`, `LIMIT_UPLOADS_PER_HOUR`, `LIMIT_SIGNUPS_PER_HOUR` and `MAX_TEST_MB`. Requests from localhost (seed, tests) are not limited.


## Profile photos
- `PUT /api/me/avatar`, body = the image (`image/png`, `image/jpeg` or `image/webp`, max 2 MB). The type is checked by the file's first bytes; SVG is refused. Every user object (`userJson`) now has `avatarUrl` (`/avatars/<file>` or `null`). Previews add `artistAvatar`; `/api/tests/:id/listeners` adds `avatarUrl` per follower.
- `DELETE /api/me/avatar` removes it. A new upload replaces the old file. Files live in `data/avatars/`, and `/avatars/<file>` is served with a one-year cache (the name changes with every upload).
- The page crops the photo to a centred square and shrinks it to 256×256 WebP (JPEG on Safari) before uploading (`public/avatar.js`, `HMAvatar.choose()`). `HMAvatar.html(user, size)` draws the photo, or the first letter when there is none.
- Where it's changed: Studio → Profile (artists), the top of `/feed` (fans). The photo in the top nav links there.
- Demo accounts get illustrated, abstract avatars (`scripts/demo-avatars.js`, never photos of real people) from `npm run seed:avatars`, which `seed`, `seed:showcase` and `SEED_SHOWCASE=1` also run. It only fills accounts that have no photo, and leaves about 1 in 7 fans without one.

## What fans rate, skipping, reviewed status
- Each preview has `criteria`: which of `hook`, `vocals`, `production`, `vibe` fans rate (1–5). New previews default to `["hook", "vibe"]`; `[]` means no rating step at all. Previews made before this have no `criteria` field and keep all four. Set it on `POST /api/tests`, change it with `PATCH /api/tests/:id` (owner); the AI assistant can set it too. Ratings for criteria the preview doesn't ask for are dropped, and the dashboard only shows the asked ones. With `[]`, fans still get the full rating bonus in points.
- Fan page: **Skip ⏭** in the top bar ends the version where the fan is (it counts as a drop-off there) and goes to the next one without rating. With no criteria, "Rate it" becomes "Next version" / "Continue to vote".
- After the review: **← Back to my feed** for logged-in listeners, **← Back to HypeMap** (`/`) for everyone else.
- `/api/feed` and `/api/artists/:id` previews have `mine`: `"reviewed"` (this account voted), `"started"` (pressed play, no vote yet) or `null`. Pages show **✓ Reviewed → See results** and **▶ Not finished → Finish**; a reviewed preview stays clickable after it expires, to see the results.

## Genres and "Artists you might like"
- `GET /api/genres` → `{ genres: [{key, label}], max: { artist: 3, listener: 5 } }`. Every user object has `genres` (keys). Set them with `PATCH /api/me { genres: [...] }`: known keys only, at most 3 for artists (Studio → Profile) and 5 for listeners (the "My genres" chips on `/feed`).
- `GET /api/me/recommendations` (listeners): up to 6 artists they don't follow yet, each with `because` (the shared genres), `followers` and `previews`. Taste = the listener's own genres (weight 2) + the genres of the artists they follow (1 each). Artists that share the most come first, then the most followed ("Popular on HypeMap"). Logic and tests: `lib/genres.js`, `test/genres.test.js`.
- `/feed` shows "Artists you might like" with Follow buttons. A new listener who follows nobody sees the genre picker open. Following a suggestion brings in the next one.
- Demo artists get genres from `npm run seed:avatars`, which is also run on boot with `SEED_SHOWCASE=1`; it only fills artists that have none.
