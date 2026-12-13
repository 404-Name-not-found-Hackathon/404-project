# Spec: rewards, points and free tickets

Shared contract for the rewards issues (backend @duxv, fan pages @CatalinMnd, artist side @xnabber). Build against this; change it only in a PR that tags the other two.

## The idea
Listeners earn **points** for real reviews: blind track tests and concert reviews. Artists and venues offer **free tickets** for their shows as rewards. A listener with enough points claims a ticket, or the artist **gives one by hand** to their most loyal fans (the studio's Top fans list). Every ticket has a **QR code** on the fan's phone; at the door the artist scans it once on `/check` (the guest list in the studio shows who is in). Artists get more and better reviews; fans get to see the show for free.

## Earning points (logged-in listeners only)
| Action | Points | Condition |
|---|---|---|
| Track test finished | **10** | ranking sent, and listened to at least 50% of every version (`reached`) |
| + ratings | **+5** | rated every version |
| + comment | **+5** | at least one comment pinned to a second |
| Concert review | **15** | right show code (they were there) |
| + written review | **+5** | at least 20 characters of text |

Rules:
- Points are given **when the review is saved**, never later from the client.
- One review per account per track or show already exists (#21), so no double points.
- **No points** for reviewing your own preview or show, or when the test was rushed (total listening time under 40% of the tracks' length).
- **Daily cap: 60 points** per account (UTC day). Above it the review still counts; it just earns 0, and the answer says so.
- Anonymous fans can still review, with no points. The fan pages invite them to log in first: "Log in to earn points toward free tickets".

## Quality score: we reward serious answers, never opinions
Rewards make people answer, but they also tempt some to click through just for points. So the points above are **multiplied by a quality score** from 0.1 to 1 (`lib/rewards.js`), computed on the server when the review is saved:

- **Track test**: `0.4 + 0.6 × share of each version actually heard`, then **−25% for each red flag**:
  - `same-rating-everywhere`: 8+ ratings, all identical
  - `ranking-contradicts-ratings`: the fan's #1 is rated 1.5+ points lower (on average) than their last place
  - `comment-contradicts-rating`: a negative comment on a version they rated 4.5+, or a positive one on a version they rated 1.5 or less
  - `tap-spam`: more than 40 taps per minute heard (20+ taps)
- **Concert review**: `0.5 + 0.5 × share of the setlist rated`, with `same-rating-everywhere` (6+ answers), `comment-contradicts-rating` and `few-songs` (less than a third of a 4+ song setlist).
- **The opinion itself never changes the points.** A fan who honestly disliked every version earns exactly as much as one who loved them. Rewarding high ratings would teach fans to give high ratings, and the artist would lose the honest feedback the whole product is for.
- The answer's `points` has `quality`, `flags` and a readable `reason`, e.g. `"14 of 20: quality 70%"`. The score is also stored on the session / review (`quality: {score, flags}`), so the statistics can weight or filter answers later.
- A fan who only sends `favorite` (before #22 ships the ranking screen) still counts as having voted.

## Data (in `db`)
```js
db.points  = { [userId]: [{ id, at, kind: 'track' | 'concert' | 'claim' | 'refund', ref, points, note }] }  // append-only; balance = sum
db.rewards = { [rewardId]: { id, ownerId, concertId | null, title, description, cost, stock, claimed, expiresAt, createdAt, active } }
db.vouchers = { [code]: { code, rewardId, userId, status: 'issued' | 'redeemed' | 'cancelled', gifted?: true, issuedAt, redeemedAt } }   // gifted: given by the artist, no points spent
// existing objects get:
concert.ownerId            // artist who created the show while logged in (null for old shows)
review.userId              // on concert reviews, like test sessions already have
```
`code`: 8 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no 0/O/1/I), unique.

## API
| Method | Route | Who | Body / result |
|---|---|---|---|
| `GET` | `/api/me/points` | listener | `{balance, today, dailyCap, history: [entry], next: {reward, missing}}` |
| `GET` | `/api/rewards?artist=` | anyone | active rewards with stock left: `[{id, title, description, cost, left, artistId, artistName, concert: {venue, date} \| null, expiresAt}]` |
| `POST` | `/api/rewards` | artist | `{title, description?, concertId?, cost (20–1000, default 100), stock (1–500), expiresAt?}` → `201 reward` |
| `PATCH` | `/api/rewards/:id` | owner | `{stock?, active?, cost?}` |
| `GET` | `/api/me/rewards` | artist | my rewards with `claimed` and the guest list (`vouchers`: userId, userName, avatarUrl, gifted, status, time) |
| `GET` | `/api/me/fans` | artist | top fans (accounts that reviewed my tracks/shows), most loyal first: `[{id, name, avatarUrl, follower, tracks, shows, quality, lastAt, score, tickets}]` |
| `POST` | `/api/rewards/:id/give` | owner | `{userId}` (a fan account) → `201 {voucher, userName, reward}`; no points; `410` none left, `409` already has it |
| `POST` | `/api/rewards/:id/claim` | listener | → `201 {voucher, balance}`; `402` not enough points, `410` out of stock or expired, `409` already has a voucher for this reward |
| `GET` | `/api/me/vouchers` | listener | `[{code, status, gifted, reward, issuedAt}]` |
| `POST` | `/api/vouchers/:code/redeem` | reward owner | checks the ticket in at the door → `{ok, voucher, listenerName, avatarUrl, gifted}`; `409` already used (with `redeemedAt`) or given back, `404` not your tickets |
| `POST` | `/api/vouchers/:code/revoke` | reward owner | takes a ticket back (points refunded if the fan paid); `409` already taken back |
| `POST` | `/api/vouchers/:code/cancel` | listener (before use) | points refunded (`refund` entry), stock back |

Session (`POST /api/tests/:id/sessions`) and concert review answers gain `points: {earned, reason, balance}` so the fan page can celebrate.

Claiming is all-or-nothing: check balance, stock and expiry, then write the `claim` entry, the voucher and `claimed + 1` in the same tick (Node is single-threaded, so no `await` in between).

### Also
- `GET /api/me/concerts` (artist): `[{id, artist, venue, date, reviews, dashboardUrl}]`, for the studio's offer form. Shows created while logged in as an artist get `ownerId`; only the owner, logged in, opens `/api/concerts/:id/results` (the key alone is not enough; fans get 403).
- The concert results add `reviewsFromAccounts` (reviews that could earn points).
- One concert review per account (`409` from any device), like track tests.
- A ticket's QR encodes `<origin>/check?code=<CODE>`, so the artist's phone camera opens the door check with the code. `claim`, `give` and `/api/me/vouchers` return `qr: '/qr.svg?data=…'`.
- `POST /api/dev/points {email, points}` is **local development only** (`404` in production and from outside localhost). The seed uses it to give `fan@demo.hm` 85 points "from earlier days", one review away from the 100-point ticket.

## Pages
| Path | Who | Owner |
|---|---|---|
| fan pages after a review | "+20 points" with a progress bar toward the cheapest reward | @CatalinMnd |
| `/feed#tickets` | listener: my tickets (gifted or claimed) and points; points also in the top nav menu | @CatalinMnd |
| `/studio` → Tickets | artist: ticket batches for their shows, guest list per batch (take back, copy names), Top fans with "Give ticket" | @xnabber |
