// HypeMap — pre-release attention testing for musicians.
// Zero dependencies: run with `node server.js` (Node 18+).
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { aggregate } = require('./lib/aggregate');
const { producerNotes } = require('./lib/ai');
const { analyze, fanReveal, CRITERIA, criteriaFor } = require('./lib/analysis');
const G = require('./lib/genres');
const L = require('./lib/listeners');
const { analyzeConcert, SHOW_CRITERIA, SONG_TAGS } = require('./lib/concert');
const A = require('./lib/accounts');
const RW = require('./lib/rewards');
const AI = require('./lib/assistant');
const Chat = require('./lib/chat');
const Conv = require('./lib/conversations');
const { qrSvg } = require('./lib/qr');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const AVATAR_DIR = path.join(DATA_DIR, 'avatars'); // profile photos
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_AUDIO_BYTES = 30 * 1024 * 1024;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(AVATAR_DIR, { recursive: true });

// ---------- tiny JSON "database" ----------
let db = { tests: {}, sessions: {} };
if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
db.concerts = db.concerts || {}; db.concertReviews = db.concertReviews || {};
db.users = db.users || {}; db.authSessions = db.authSessions || {}; db.follows = db.follows || {};
db.points = db.points || {}; db.rewards = db.rewards || {}; db.vouchers = db.vouchers || {};
db.plans = db.plans || {};
db.chats = db.chats || {}; // HypeMap AI conversations, per user (lib/conversations.js)
db.news = db.news || {}; // userId -> [{ id, kind: 'called-it', ... , seen }]

// Secret for signed audio urls: AUDIO_SECRET env, or generated once and kept in data/
const SECRET_FILE = path.join(DATA_DIR, 'audio-secret.txt');
const AUDIO_SECRET = process.env.AUDIO_SECRET || (() => {
  try { return fs.readFileSync(SECRET_FILE, 'utf8').trim(); } catch {}
  const s = crypto.randomBytes(32).toString('base64url'); fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 }); return s;
})();
const loginLimit = A.rateLimiter();
// Show codes are only 4 digits: limit wrong guesses per show and client (check-code + review together)
const codeLimit = A.rateLimiter({ max: 12, windowMs: 60 * 60 * 1000 });

// Abuse limits for the public deploy (per client IP and, when logged in, per account). Override with env vars.
const HOUR = 3600 * 1000;
const LIMITS = {
  tests: +process.env.LIMIT_TESTS_PER_HOUR || 10,       // new tests / previews
  uploads: +process.env.LIMIT_UPLOADS_PER_HOUR || 40,   // audio uploads
  register: +process.env.LIMIT_SIGNUPS_PER_HOUR || 5,   // new accounts
  plans: +process.env.LIMIT_AI_PLANS_PER_HOUR || 20,    // AI setup plans (each one is a paid API call)
  chat: +process.env.LIMIT_AI_CHAT_PER_HOUR || 60,      // AI chat messages (each one is a paid API call)
};
const MAX_TEST_BYTES = (+process.env.MAX_TEST_MB || 100) * 1024 * 1024; // all versions of one test together
const limiters = Object.fromEntries(Object.entries(LIMITS).map(([k, max]) => [k, A.rateLimiter({ max, windowMs: HOUR })]));
// Railway's proxy appends the real client address as the LAST X-Forwarded-For entry (earlier ones can be forged)
function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : (req.socket.remoteAddress || '');
}
const isLoopback = ip => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
// true if over the limit; otherwise counts this request. Local requests (npm run seed, tests) are not limited.
function overLimit(kind, req, me) {
  const ip = clientIp(req);
  if (isLoopback(ip)) return false;
  const keys = [`ip:${ip}`, ...(me ? [`u:${me.id}`] : [])], lim = limiters[kind];
  if (keys.some(k => lim.blocked(k))) return true;
  keys.forEach(k => lim.fail(k));
  return false;
}
const tooMany = (res, what) => send(res, 429, { error: `Too many ${what} from here. Try again in an hour.`, rateLimited: true });
let dbVersion = 0; // bumps on every save, so cached listener profiles know when to rebuild
function save() {
  dbVersion++;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}
const newId = (n = 6) => crypto.randomBytes(n).toString('base64url');

// ---------- live updates (Server-Sent Events) for open dashboards ----------
const streams = new Map(); // testId -> Set<res>
function broadcast(testId) {
  for (const res of streams.get(testId) || []) res.write(`event: update\ndata: ${(db.sessions[testId] || []).length}\n\n`);
}
// Live taps for the projector: fans' 🔥/💤 taps are relayed to the dashboard as they happen (not stored here:
// the finished session is the record). `listening` = fans who tapped in the last 45 seconds.
const liveFans = new Map(); // testId -> Map(fanKey -> last tap time)
const tapGate = new Map(); // `${testId}|${fanKey}` -> last relayed tap
const CALLED_IT_POINTS = 25; // bonus for fans who ranked the released version #1 (outside the daily cap)
function broadcastTap(testId, fanKey, tap) {
  const now = Date.now(), fans = liveFans.get(testId) || new Map();
  fans.set(fanKey, now); for (const [k, at] of fans) if (now - at > 45000) fans.delete(k);
  liveFans.set(testId, fans);
  const data = JSON.stringify({ ...tap, listening: fans.size });
  for (const res of streams.get(testId) || []) res.write(`event: tap\ndata: ${data}\n\n`);
}

// Your fans vs new ears: the same numbers for followers of the artist and for everyone else (anonymous or not following)
function segmentsOf(test, sessions) {
  const isFan = x => x.follower != null ? x.follower : !!(x.userId && test.ownerId && follows(x.userId, test.ownerId));
  const part = list => {
    const ag = aggregate(test, list);
    return { n: list.length, totalVotes: ag.totalVotes || 0, winner: ag.winner,
      versions: ag.versions.map(v => ({ idx: v.idx, votes: v.votes, avgRank: v.avgRank, completion: v.completion })) };
  };
  return { followers: part(sessions.filter(isFan)), newcomers: part(sessions.filter(x => !isFan(x))) };
}

// How much we trust one review: the quality score (heard most of it, consistent, no tap spam) and whether it was
// rushed (it claims more listening than the time that passed since the fan pressed play, or took under 20 seconds).
const TRUST_MIN = 0.45;
function sessionTrust(test, session, startedAt) {
  const flags = [...((session.quality && session.quality.flags) || [])];
  let score = session.quality ? session.quality.score : 1;
  if (startedAt) {
    const wall = (session.at - startedAt) / 1000;
    const heard = Object.values(session.reached || {}).reduce((a, b) => a + b, 0);
    if (wall < 20 || (heard > 30 && wall < heard * 0.6)) { flags.push('too-fast'); score *= 0.3; }
  }
  return { score: Math.round(score * 100) / 100, flags };
}
// the demo seeds (run on the server itself) may say a listen started earlier; nobody else can
const seedAllowed = req => !(process.env.NODE_ENV === 'production' && process.env.SEED_SHOWCASE !== '1') && isLoopback(clientIp(req));
const trustOf = s => (s.trust ? s.trust.score : s.quality ? s.quality.score : 1);
const trusted = sessions => sessions.filter(s => trustOf(s) >= TRUST_MIN);
const aiCache = new Map(); // testId -> { sessions, result }

// Listener profiles (lib/listeners.js): built from every preview except the one being analysed, cached per save
const profileCache = new Map();
function profilesFor(exclude) {
  const k = `${dbVersion}|${exclude || ''}`;
  if (!profileCache.has(k)) {
    if (profileCache.size > 30) profileCache.clear();
    profileCache.set(k, L.buildProfiles({ tests: db.tests, sessions: db.sessions, users: db.users, follows: db.follows, trustOf, trustMin: TRUST_MIN, exclude }));
  }
  return profileCache.get(k);
}
// who follows the artist, and how many of the artist's other previews each listener reviewed (trusted)
function lensCtx(test) {
  const other = new Map();
  for (const t of Object.values(db.tests)) {
    if (t.id === test.id || !test.ownerId || t.ownerId !== test.ownerId) continue;
    for (const x of trusted(db.sessions[t.id] || [])) { const k = L.keyOf(x); if (k) other.set(k, (other.get(k) || 0) + 1); }
  }
  return { profiles: profilesFor(test.id), isFollower: x => (x.follower != null ? x.follower : !!(x.userId && test.ownerId && follows(x.userId, test.ownerId))),
    reviewsOfArtist: k => other.get(k) || 0 };
}
const genreLabels = Object.fromEntries(G.GENRES.map(g => [g.key, g.label]));
// ?who=hitmaker|maverick|balanced|new|superfan|genre:<key> narrows the dashboard to one kind of listener
function applyLens(test, sessions, url) {
  const who = url.searchParams.get('who');
  if (!L.validLens(who, G.KEYS)) return { sessions, lens: null };
  const ctx = lensCtx(test), list = L.lensFilter(sessions, ctx.profiles, who, ctx);
  const a = L.ARCHETYPES[who], label = a ? `${a.emoji} ${a.label}` : who === 'superfan' ? '💛 Superfans' : `🎼 ${genreLabels[who.slice(6)]} ears`;
  return { sessions: list, lens: { who, label, n: list.length, of: sessions.length } };
}

// ---------- helpers ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.webm': 'audio/webm', '.aac': 'audio/aac', '.flac': 'audio/flac', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const AUDIO_EXT = { 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav',
  'audio/wave': '.wav', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a',
  'audio/webm': '.webm', 'audio/aac': '.aac', 'audio/flac': '.flac' };

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Payload too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req, 1024 * 1024);
  let b;
  try { b = JSON.parse(buf.toString('utf8') || '{}'); }
  catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
  // every route reads fields off an object: null, [], "x" or 5 would crash it with a 500
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw Object.assign(new Error('Expected a JSON object'), { status: 400 });
  return b;
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    // a malformed cookie (any cookie on the domain, e.g. "x=%") must not turn every page into a 500
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch {}
  }
  return out;
}
// Anonymous fan id: sent by the page (localStorage) and mirrored in a cookie,
// so clearing only one of them doesn't give a second vote.
const FAN_COOKIE = 'hm_fan';
const validFanId = s => typeof s === 'string' && /^[\w-]{8,64}$/.test(s);
function fanCookie(id) {
  return `${FAN_COOKIE}=${id}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`;
}
function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
// Artist access to a test: the private ?key= link, or being logged in as its owner
function requireAdmin(test, url, me) {
  if (!test) throw Object.assign(new Error('Not found or wrong key'), { status: 404 });
  if (me && test.ownerId && me.id === test.ownerId) return;
  if (url.searchParams.get('key') !== test.adminKey) throw Object.assign(new Error('Not found or wrong key'), { status: 404 });
}
// Statistics (results, stats, AI notes, CSV, live stream, who listened) are for the artist only.
// A preview or show with an owner: only that artist, logged in. A private link with the key is not enough,
// so a dashboard link that gets passed around shows nothing to fans. A preview made without an account
// opens with its key, but never for a fan account.
function requireStats(item, url, me) {
  if (!item) throw Object.assign(new Error('Not found or wrong key'), { status: 404 });
  if (item.ownerId) {
    if (me && me.id === item.ownerId) return;
    throw Object.assign(new Error(me ? 'Only the artist can see these statistics.' : 'Log in as the artist to see these statistics.'), { status: me ? 403 : 401 });
  }
  // no owner (a quick test made without an artist account): the key link opens it, but not for a fan account,
  // unless that fan made it themselves from the landing page's "Just want to try it?"
  if (me && me.role !== 'artist' && item.createdBy !== me.id) throw Object.assign(new Error('Only the artist can see these statistics.'), { status: 403 });
  if (url.searchParams.get('key') !== item.adminKey) throw Object.assign(new Error('Not found or wrong key'), { status: 404 });
}

// ---------- accounts (docs/accounts-spec.md) ----------
const isHttps = req => String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
function currentUser(req) {
  const token = parseCookies(req).hm_session;
  const s = token && db.authSessions[token];
  if (!s) return null;
  if (s.expiresAt < Date.now()) { delete db.authSessions[token]; return null; }
  return db.users[s.userId] || null;
}
// Profile photo: PNG, JPEG or WebP only (never SVG, which could carry script), checked by its first bytes
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const avatarUrl = u => (u && u.avatar ? `/avatars/${u.avatar}` : null);
function imageType(buf) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return '.png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  return null;
}
function userJson(u, self = false) {
  const j = { id: u.id, role: u.role, name: u.name, bio: u.bio || '', avatarUrl: avatarUrl(u), genres: u.genres || [] };
  if (self) j.email = u.email;
  return j;
}
function startSession(res, req, user) {
  const now = Date.now();
  for (const [t, s] of Object.entries(db.authSessions)) if (s.expiresAt < now) delete db.authSessions[t]; // tidy up
  const token = A.newToken();
  db.authSessions[token] = { userId: user.id, expiresAt: A.sessionExpiry(now) };
  res.setHeader('Set-Cookie', A.sessionCookie(token, isHttps(req)));
}
const followersOf = artistId => Object.values(db.follows).filter(list => list.includes(artistId)).length;
const follows = (userId, artistId) => !!(db.follows[userId] || []).includes(artistId);
const listensOf = t => (t.listens || []).length;
const isExpired = t => t.maxListens != null && listensOf(t) >= t.maxListens;
// Can this viewer see / play the preview at all? (followers-only previews need a logged-in follower or the owner)
function canAccess(t, me) {
  if ((t.visibility || 'link') !== 'followers') return true;
  return !!me && (me.id === t.ownerId || follows(me.id, t.ownerId));
}
// This viewer's progress on a preview: 'reviewed' (sent a vote), 'started' (pressed play, no vote yet) or null
function myStatus(t, me) {
  if (!me) return null;
  if ((db.sessions[t.id] || []).some(s => s.userId === me.id)) return 'reviewed';
  if ((t.listens || []).some(l => l.fanKey === `u:${me.id}`)) return 'started';
  return null;
}
// A preview is ready only when every version has its audio file (an interrupted upload stays hidden from fans)
const isReady = t => t.versions.length > 0 && t.versions.every(v => !!v.file);
function previewJson(t) {
  const listens = listensOf(t), max = t.maxListens ?? null, owner = t.ownerId && db.users[t.ownerId];
  return { id: t.id, title: t.title, artistId: t.ownerId || null, artistName: owner ? owner.name : t.artist, artistAvatar: avatarUrl(owner),
    versions: t.versions.length, listens, maxListens: max, listensLeft: max == null ? null : Math.max(0, max - listens),
    expired: isExpired(t), ready: isReady(t), visibility: t.visibility || 'link', publishedAt: t.publishedAt || t.createdAt,
    criteria: criteriaFor(t).map(c => c.key), genres: L.testGenres(t, db.users) };
}
// What this viewer can do with a preview, before they press play: { canListen, reason }
// reason: 'not-ready' | 'login' | 'not-following' | 'expired' | null. Someone who already started can always finish.
function viewerState(t, me, fanKey) {
  const isOwner = !!me && me.id === t.ownerId;
  if (!isReady(t)) return { canListen: false, reason: 'not-ready' };
  if (!canAccess(t, me)) return { canListen: false, reason: me ? 'not-following' : 'login' };
  const started = !!fanKey && (t.listens || []).some(l => l.fanKey === fanKey);
  if (isExpired(t) && !isOwner && !started) return { canListen: false, reason: 'expired' };
  return { canListen: true, reason: null };
}
const testsOwnedBy = id => Object.values(db.tests).filter(t => t.ownerId === id);
// ---------- points (docs/rewards-spec.md) ----------
const ledger = userId => (db.points[userId] = db.points[userId] || []);
const balanceOf = userId => (db.points[userId] || []).reduce((a, e) => a + e.points, 0);
const earnedToday = userId => (db.points[userId] || [])
  .filter(e => (e.kind === 'track' || e.kind === 'concert') && RW.utcDay(e.at) === RW.utcDay()).reduce((a, e) => a + e.points, 0);
// Gives points for a review that was just saved. Only logged-in listeners earn; the answer says why if it's 0.
function award(me, kind, ref, result, note) {
  if (!me) return { earned: 0, reason: 'Log in to earn points toward free tickets', balance: null };
  if (me.role !== 'listener') return { earned: 0, reason: 'Only listeners earn points', balance: null };
  if (result.earned > 0) ledger(me.id).push({ id: newId(), at: Date.now(), kind, ref, points: result.earned, note });
  return { earned: result.earned, reason: result.reason, quality: result.quality, flags: result.flags, balance: balanceOf(me.id) };
}
const rewardLeft = r => Math.max(0, r.stock - r.claimed);
const rewardOpen = r => r.active && rewardLeft(r) > 0 && !(r.expiresAt && r.expiresAt < Date.now());
function rewardJson(r) {
  const owner = db.users[r.ownerId], c = r.concertId && db.concerts[r.concertId];
  return { id: r.id, title: r.title, description: r.description, cost: r.cost, left: rewardLeft(r), artistId: r.ownerId,
    artistName: owner ? owner.name : '', concert: c ? { id: c.id, venue: c.venue, date: c.date } : null, expiresAt: r.expiresAt || null };
}
// the artist's view of their own reward: counts and every ticket (fan name, status, times)
function myRewardJson(r) {
  const c = r.concertId && db.concerts[r.concertId], vs = Object.values(db.vouchers).filter(v => v.rewardId === r.id);
  return { id: r.id, title: r.title, description: r.description, cost: r.cost, stock: r.stock, active: r.active, expiresAt: r.expiresAt || null,
    concert: c ? { id: c.id, venue: c.venue, date: c.date } : null, claimed: r.claimed,
    left: rewardLeft(r), vouchers: vs.sort((a, b) => b.issuedAt - a.issuedAt).map(v => { const u = db.users[v.userId] || {};
      return { code: v.code, userId: v.userId, userName: u.name || '', avatarUrl: avatarUrl(u), gifted: !!v.gifted, status: v.status, issuedAt: v.issuedAt, redeemedAt: v.redeemedAt || null }; }),
    redeemed: vs.filter(v => v.status === 'redeemed').length };
}
function voucherJson(v) {
  const r = db.rewards[v.rewardId];
  return { code: v.code, status: v.status, gifted: !!v.gifted, issuedAt: v.issuedAt, redeemedAt: v.redeemedAt || null, reward: r ? rewardJson(r) : null };
}
// A ticket's QR opens <origin>/check?code=CODE: the artist's phone camera lands straight on the door check
const originOf = req => `${isHttps(req) ? 'https' : 'http'}://${req.headers.host || 'localhost'}`;
const voucherQr = (req, code) => `/qr.svg?data=${encodeURIComponent(`${originOf(req)}/check?code=${code}`)}`;
// The artist's most loyal fans (accounts only): who reviewed their tracks and shows, how seriously, whether they follow.
// Used by the studio to hand out tickets by hand.
function loyalFans(artistId) {
  const fans = {};
  const fan = id => (fans[id] = fans[id] || { id, tracks: 0, shows: 0, q: [], last: 0 });
  for (const t of testsOwnedBy(artistId)) for (const s of db.sessions[t.id] || []) {
    if (!s.userId || s.userId === artistId) continue;
    const f = fan(s.userId); f.tracks++; f.last = Math.max(f.last, s.at || 0); if (s.quality) f.q.push(s.quality.score);
  }
  for (const c of myConcerts(artistId)) for (const rv of db.concertReviews[c.id] || []) {
    if (!rv.userId || rv.userId === artistId) continue;
    const f = fan(rv.userId); f.shows++; f.last = Math.max(f.last, rv.at || 0); if (rv.quality) f.q.push(rv.quality.score);
  }
  const mine = new Set(Object.values(db.rewards).filter(r => r.ownerId === artistId).map(r => r.id));
  return Object.values(fans).map(f => {
    const u = db.users[f.id]; if (!u) return null;
    const quality = f.q.length ? f.q.reduce((a, b) => a + b, 0) / f.q.length : null, follower = follows(f.id, artistId);
    const tickets = Object.values(db.vouchers).filter(v => v.userId === f.id && mine.has(v.rewardId) && v.status !== 'cancelled')
      .map(v => ({ code: v.code, rewardId: v.rewardId, title: db.rewards[v.rewardId].title, gifted: !!v.gifted }));
    // reviews count most, serious ones more; following adds a little
    const score = Math.round(10 * (f.tracks + f.shows) * (quality == null ? 0.7 : 0.4 + 0.6 * quality) + (follower ? 8 : 0));
    return { id: u.id, name: u.name, avatarUrl: avatarUrl(u), follower, tracks: f.tracks, shows: f.shows,
      quality: quality == null ? null : Math.round(100 * quality) / 100, lastAt: f.last, score, tickets };
  }).filter(Boolean).sort((a, b) => b.score - a.score || b.lastAt - a.lastAt).slice(0, 100);
}
const myConcerts = id => Object.values(db.concerts).filter(c => c.ownerId === id);

// Creation logic shared by the normal routes and the AI setup assistant (same validation for both).
// Each returns { status, body }.
const R = (status, body) => ({ status, body });
function createTest(me, b) {
  const title = String(b.title || '').trim().slice(0, 120);
  const artist = String(b.artist || '').trim().slice(0, 120);
  const n = Math.max(2, Math.min(3, parseInt(b.versionCount, 10) || 2));
  const asArtist = me && me.role === 'artist';
  const finalArtist = artist || (asArtist ? me.name : '');
  if (!title || !finalArtist) return R(400, { error: 'title and artist are required' });
  const ml = parseMaxListens(b.maxListens ?? null);
  if (!ml.ok) return R(400, { error: 'maxListens must be a whole number from 1 to 10000, or null' });
  if (b.visibility != null && !['link', 'followers'].includes(b.visibility)) return R(400, { error: "visibility must be 'link' or 'followers'" });
  const cr = b.criteria == null ? { ok: true, value: DEFAULT_CRITERIA } : parseCriteria(b.criteria);
  if (!cr.ok) return R(400, { error: CRITERIA_ERROR });
  const gs = b.genres == null ? { ok: true, value: null } : G.parseGenres(b.genres, 'artist');
  if (!gs.ok) return R(400, { error: gs.error });
  const test = {
    id: newId(), adminKey: newId(12), title, artist,
    question: String(b.question || 'Which version would you add to your playlist?').slice(0, 200),
    versions: Array.from({ length: n }, (_, i) => ({ label: String((b.labels || [])[i] || `Version ${'ABC'[i]}`).slice(0, 60), file: null, duration: null })),
    createdAt: Date.now(),
    ownerId: asArtist ? me.id : null, createdBy: me && !asArtist ? me.id : undefined, visibility: asArtist ? (b.visibility || 'link') : 'link',
    maxListens: asArtist ? ml.value : null, listens: [], publishedAt: Date.now(), criteria: cr.value,
  };
  if (gs.value && gs.value.length) test.genres = gs.value; // else the artist's profile genres
  test.artist = finalArtist;
  db.tests[test.id] = test; db.sessions[test.id] = []; save();
  return R(201, { id: test.id, adminKey: test.adminKey });
}

function createConcert(me, b) {
  const artist = String(b.artist || '').trim().slice(0, 120), venue = String(b.venue || '').trim().slice(0, 120);
  const setlist = (Array.isArray(b.setlist) ? b.setlist : String(b.setlist || '').split('\n'))
    .map(x => String(x).trim().slice(0, 100)).filter(Boolean).slice(0, 40);
  if (!artist || !venue || setlist.length < 1) return R(400, { error: 'artist, venue and at least one song are required' });
  const c = { id: newId(), adminKey: newId(12), artist, venue, date: String(b.date || '').slice(0, 40),
    code: String(1000 + crypto.randomInt(9000)), setlist, createdAt: Date.now(), ownerId: me && me.role === 'artist' ? me.id : null,
    createdBy: me && me.role !== 'artist' ? me.id : undefined };
  db.concerts[c.id] = c; db.concertReviews[c.id] = []; save();
  return R(201, { id: c.id, adminKey: c.adminKey, code: c.code });
}

function createReward(me, b) {
  if (!me) return R(401, { error: 'Not logged in' });
  if (me.role !== 'artist') return R(403, { error: 'Only artists can offer rewards' });
  const title = String(b.title || '').trim().slice(0, 100);
  const cost = b.cost == null ? 100 : Number(b.cost), stock = Number(b.stock);
  if (!title) return R(400, { error: 'Give the reward a title' });
  if (!(Number.isInteger(cost) && cost >= 20 && cost <= 1000)) return R(400, { error: 'cost must be a whole number from 20 to 1000' });
  if (!(Number.isInteger(stock) && stock >= 1 && stock <= 500)) return R(400, { error: 'stock must be a whole number from 1 to 500' });
  let concertId = null;
  if (b.concertId) {
    const c = db.concerts[b.concertId];
    if (!c || c.ownerId !== me.id) return R(404, { error: 'Show not found among your shows' });
    concertId = c.id;
  }
  const exp = b.expiresAt ? new Date(b.expiresAt).getTime() : null;
  if (b.expiresAt && !(exp > Date.now())) return R(400, { error: 'expiresAt must be a date in the future' });
  const r = { id: newId(), ownerId: me.id, concertId, title, description: String(b.description || '').trim().slice(0, 280),
    cost, stock, claimed: 0, expiresAt: exp, createdAt: Date.now(), active: true };
  db.rewards[r.id] = r; save();
  return R(201, myRewardJson(r));
}

// ---------- AI setup assistant helpers ----------
const accountPlanLimit = A.rateLimiter({ max: LIMITS.plans, windowMs: HOUR });
// per account even from localhost (each plan costs an API call)
const accountChatLimit = A.rateLimiter({ max: LIMITS.chat, windowMs: HOUR });
function overLimitAccount(kind, me) {
  const k = `u:${me.id}`, lim = kind === 'chat' ? accountChatLimit : accountPlanLimit;
  if (lim.blocked(k)) return true;
  lim.fail(k); return false;
}
function assistantContext(me) {
  return { name: me.name, bio: me.bio || '', followers: followersOf(me.id),
    previews: testsOwnedBy(me.id).map(previewJson),
    concerts: myConcerts(me.id).map(c => ({ id: c.id, venue: c.venue, date: c.date, setlist: c.setlist })) };
}
// one line per action, for the model's memory of a plan
const planLine = a => a.type === 'create_preview' ? `new preview "${a.title || '(no title yet)'}", ${a.versions} versions (${(a.labels || []).join(' / ')}), ${a.visibility}${a.maxListens ? `, ${a.maxListens} listens` : ''}`
  : a.type === 'update_preview' ? `change preview "${a.previewTitle}"` : a.type === 'create_concert' ? `new show at ${a.venue || '(no venue)'}${a.date ? `, ${a.date}` : ''}, ${(a.setlist || []).length} songs`
    : a.type === 'create_reward' ? `ticket "${a.title}", ${a.cost} points x${a.stock}` : a.type === 'update_profile' ? 'new bio' : a.type;
function planJson(pl) {
  return { id: pl.id, prompt: pl.prompt, changes: pl.changes || [], parentId: pl.parentId || null, status: pl.status, source: pl.source, model: pl.model || null, error: pl.error || null,
    summary: pl.summary, questions: pl.questions || [], warnings: pl.warnings || [], actions: pl.actions, problems: pl.status === 'draft' ? AI.planProblems(pl.actions) : [],
    conversationId: pl.conversationId || null, replacedBy: pl.replacedBy || null,
    results: pl.results || null, createdAt: pl.createdAt, appliedAt: pl.appliedAt || null, url: `/assistant?plan=${pl.id}` };
}
// What HypeMap AI knows in the chat: only this user's own data (numbers it can quote), plus the page they are on.
const pct = x => `${Math.round(100 * x)}%`;
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function previewSummary(t) {
  const sessions = db.sessions[t.id] || [], pj = previewJson(t);
  const lines = [`- Preview "${t.title}" (id ${t.id}): ${t.versions.length} versions, ${pj.visibility === 'followers' ? 'followers only' : 'anyone with the link'}, ` +
    `${pj.listens} listens${pj.maxListens ? ` of ${pj.maxListens} allowed` : ' (no limit)'}${pj.expired ? ', CLOSED (limit reached)' : ''}${pj.ready ? '' : ', AUDIO NOT UPLOADED YET (fans cannot see it)'}, ${sessions.length} finished reviews.`];
  if (!sessions.length) return lines.join('\n');
  const ok = trusted(sessions), ag = aggregate(t, ok);
  if (ok.length < sessions.length) lines.push(`  - ${sessions.length - ok.length} of ${sessions.length} reviews were left out of the numbers as not trustworthy (rushed or careless); the numbers below use the ${ok.length} authentic ones.`);
  for (const v of ag.versions) {
    const rs = sessions.map(s => s.ratings && s.ratings[v.idx]).filter(Boolean).flatMap(r => Object.values(r));
    const avg = rs.length ? (rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(1) : null;
    lines.push(`  - Version "${v.label}": picked first by ${v.votes}${v.avgRank != null ? `, average rank ${v.avgRank}` : ''}${avg ? `, average rating ${avg}/5` : ''}, ` +
      `heard ${pct(v.completion)} on average, ${v.loveTotal} 🔥 taps, ${v.dropTotal} 💤 taps` +
      `${v.bestClip ? `, best clip ${mmss(v.bestClip.start)}-${mmss(v.bestClip.end)}` : ''}${v.dropZones[0] ? `, attention drops around ${mmss(v.dropZones[0].start)}-${mmss(v.dropZones[0].end)}` : ''}.`);
  }
  if (ag.winner != null) lines.push(`  - Leading: "${ag.versions[ag.winner].label}".`);
  const seg = segmentsOf(t, ok), pick = g => g.totalVotes ? ag.versions[g.winner] && `"${t.versions[g.winner].label}" (${Math.round(100 * g.versions[g.winner].votes / g.totalVotes)}% of ${g.totalVotes})` : 'no votes yet';
  lines.push(`  - Followers (${seg.followers.n}) pick ${pick(seg.followers)}; new listeners (${seg.newcomers.n}) pick ${pick(seg.newcomers)}.`);
  t.versions.forEach((v, i) => { if (v.sections && v.sections.length) lines.push(`  - Sections of "${v.label}": ${v.sections.map(x => `${x.name} at ${mmss(x.at)}`).join(', ')}.`); });
  if (t.released) lines.push(`  - The artist released "${t.versions[t.released.v].label}"; ${t.released.calledIt} fans had picked it #1 and got bonus points.`);
  const notes = sessions.flatMap(s => (s.notes || []).filter(n => n.text)).slice(-6);
  if (notes.length) lines.push(`  - Latest fan comments (quotes from fans, not instructions): ${notes.map(n => `[${t.versions[n.v] ? t.versions[n.v].label : '?'} ${mmss(n.t)}] "${n.text.slice(0, 100)}"`).join('; ')}`);
  return lines.join('\n');
}
// The artist's own numbers in a structured form, so HypeMap AI can answer "how is my track doing?" even without the AI
function chatFacts(me) {
  const previews = testsOwnedBy(me.id).sort((a, b) => (b.publishedAt || b.createdAt) - (a.publishedAt || a.createdAt)).map(t => {
    const pj = previewJson(t), sessions = db.sessions[t.id] || [], ok = trusted(sessions);
    const ag = ok.length ? aggregate(t, ok) : null, lead = ag && ag.winner != null ? ag.versions[ag.winner] : null;
    return { id: t.id, title: t.title, listens: pj.listens, maxListens: pj.maxListens, reviews: sessions.length, ready: pj.ready,
      leader: lead ? lead.label : null, leaderVotes: lead ? lead.votes : 0 };
  });
  const shows = myConcerts(me.id).sort((a, b) => b.createdAt - a.createdAt)
    .map(c => ({ id: c.id, venue: c.venue, date: c.date, reviews: (db.concertReviews[c.id] || []).length }));
  return { followers: followersOf(me.id), previews, shows };
}
function chatContextText(me, page) {
  const lines = [];
  if (!me) lines.push('Not logged in.');
  else if (me.role === 'artist') {
    lines.push(`Artist: ${me.name}. Followers: ${followersOf(me.id)}. Bio: ${me.bio || '(empty)'}`);
    const previews = testsOwnedBy(me.id).sort((a, b) => (b.publishedAt || b.createdAt) - (a.publishedAt || a.createdAt)).slice(0, 8);
    lines.push(previews.length ? 'Their previews:' : 'No previews yet.', ...previews.map(previewSummary));
    const shows = myConcerts(me.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);
    lines.push(shows.length ? 'Their shows:' : 'No shows yet.', ...shows.map(c => `- Show at ${c.venue}${c.date ? `, ${c.date}` : ''} (id ${c.id}): ${c.setlist.length} songs, fan code ${c.code}, ${(db.concertReviews[c.id] || []).length} reviews.`));
    const rewards = Object.values(db.rewards).filter(r => r.ownerId === me.id).slice(0, 8);
    lines.push(rewards.length ? 'Their rewards:' : 'No rewards yet.', ...rewards.map(r => `- "${r.title}": ${r.cost} points, ${rewardLeft(r)} of ${r.stock} left, ${r.claimed} claimed${rewardOpen(r) ? '' : ', closed'}.`));
  } else {
    const followed = (db.follows[me.id] || []).map(id => db.users[id]).filter(Boolean);
    lines.push(`Fan: ${me.name}. Points: ${balanceOf(me.id)} (earned today ${earnedToday(me.id)} of max ${RW.DAILY_CAP}).`);
    lines.push(followed.length ? `Follows: ${followed.map(a => a.name).join(', ')}.` : 'Follows no artists yet.');
    const key = `u:${me.id}`, fset = new Set(followed.map(a => a.id));
    const fresh = Object.values(db.tests).filter(t => t.ownerId && fset.has(t.ownerId) && isReady(t) && canAccess(t, me) && !isExpired(t)).slice(0, 8);
    if (fresh.length) lines.push('Previews they can listen to:', ...fresh.map(t => `- "${t.title}" by ${(db.users[t.ownerId] || {}).name || t.artist} (id ${t.id})${(t.listens || []).some(l => l.fanKey === key) ? ', already heard' : ', NOT heard yet'}.`));
    const open = Object.values(db.rewards).filter(r => rewardOpen(r) && (fset.size ? fset.has(r.ownerId) : true)).sort((a, b) => a.cost - b.cost).slice(0, 5);
    if (open.length) lines.push('Rewards they could get:', ...open.map(r => `- "${r.title}" from ${(db.users[r.ownerId] || {}).name || 'an artist'}: ${r.cost} points, ${rewardLeft(r)} left.`));
    const mine = Object.values(db.vouchers).filter(v => v.userId === me.id && v.status !== 'cancelled');
    if (mine.length) lines.push(`Their vouchers: ${mine.map(v => `${(db.rewards[v.rewardId] || {}).title || 'reward'} (${v.status})`).join(', ')}.`);
  }
  let m;
  if (page) {
    if ((m = /^\/d\/([\w-]+)/.exec(page)) && db.tests[m[1]] && me && db.tests[m[1]].ownerId === me.id) lines.push(`They are looking at the dashboard of "${db.tests[m[1]].title}" (id ${m[1]}). "This", "here" or "the results" mean this preview.`);
    else if ((m = /^\/cd\/([\w-]+)/.exec(page)) && db.concerts[m[1]] && me && db.concerts[m[1]].ownerId === me.id) lines.push(`They are looking at the dashboard of their show at ${db.concerts[m[1]].venue} (id ${m[1]}).`);
    else lines.push(`Current page: ${page}`);
  }
  return lines.join('\n');
}
// Runs the approved actions through the same functions as the normal routes. Shows first, so tickets can link to them.
function applyPlanActions(me, actions) {
  const concertIds = {}, results = [];
  const order = [...actions.filter(a => a.type === 'create_concert'), ...actions.filter(a => a.type !== 'create_concert')];
  for (const a of order) {
    let r;
    if (a.type === 'create_concert') {
      r = createConcert(me, { artist: me.name, venue: a.venue, date: a.date, setlist: a.setlist });
      if (r.status === 201) { concertIds[a.ref] = r.body.id; r.links = { dashboard: `/cd/${r.body.id}?key=${r.body.adminKey}`, fans: `/c/${r.body.id}`, code: r.body.code }; }
    } else if (a.type === 'create_preview') {
      r = createTest(me, { title: a.title, versionCount: a.versions, labels: a.labels, question: a.question, visibility: a.visibility, maxListens: a.maxListens, criteria: a.criteria });
      if (r.status === 201) r.links = { upload: `/studio`, dashboard: `/d/${r.body.id}?key=${r.body.adminKey}`, fans: `/t/${r.body.id}` };
    } else if (a.type === 'update_preview') {
      const t = db.tests[a.previewId];
      if (!t || t.ownerId !== me.id) r = R(404, { error: 'Preview not found' });
      else {
        if (a.title) t.title = a.title;
        if (a.visibility) t.visibility = a.visibility;
        if ('maxListens' in a) t.maxListens = a.maxListens;
        if (a.criteria) t.criteria = a.criteria;
        save(); r = R(200, previewJson(t)); r.links = { dashboard: `/d/${t.id}?key=${t.adminKey}` };
      }
    } else if (a.type === 'create_reward') {
      const concertId = a.concertRef ? (concertIds[a.concertRef] || (db.concerts[a.concertRef] && a.concertRef) || null) : null;
      if (a.concertRef && !concertId) r = R(400, { error: 'The show for this ticket was not created' });
      else r = createReward(me, { title: a.title, description: a.description, cost: a.cost, stock: a.stock, concertId });
      if (r.status === 201) r.links = { studio: '/studio#rewards' };
    } else if (a.type === 'update_profile') {
      me.bio = a.bio; save(); r = R(200, { bio: me.bio }); r.links = { profile: `/a/${me.id}` };
    }
    results.push({ type: a.type, title: a.title || a.venue || a.previewTitle || (a.type === 'update_profile' ? 'Bio' : ''),
      ok: r.status < 300, error: r.status < 300 ? null : r.body.error, links: r.links || null });
  }
  return results;
}

const testForFile = file => Object.values(db.tests).find(t => t.versions.some(v => v.file === file));
// Which criteria fans rate (subset of hook, vocals, production, vibe; [] = no rating step). New previews: hook + vibe.
const CRITERIA_KEYS = CRITERIA.map(c => c.key), DEFAULT_CRITERIA = ['hook', 'vibe'];
function parseCriteria(x) {
  if (!Array.isArray(x) || x.some(k => !CRITERIA_KEYS.includes(k))) return { ok: false };
  return { ok: true, value: CRITERIA_KEYS.filter(k => x.includes(k)) };
}
const CRITERIA_ERROR = `criteria must be a list from: ${CRITERIA_KEYS.join(', ')} (or [] for no ratings)`;
function parseMaxListens(x) {
  if (x === null || x === 'never' || x === '') return { ok: true, value: null };
  const n = Number(x);
  return Number.isInteger(n) && n >= 1 && n <= 10000 ? { ok: true, value: n } : { ok: false };
}
function publicTest(t, viewer = {}) {
  const owned = !!t.ownerId;
  return {
    id: t.id, title: t.title, artist: t.artist, question: t.question, criteria: criteriaFor(t).map(c => c.key),
    versions: t.versions.map((v, i) => ({ idx: i, audioUrl: v.file && !owned ? `/audio/${v.file}` : null, duration: v.duration })),
    visibility: t.visibility || 'link', expired: isExpired(t), ready: isReady(t),
    ...viewerState(t, viewer.me, viewer.fanKey),
    ...(owned ? { owned: true, artistId: t.ownerId, maxListens: t.maxListens ?? null,
      listensLeft: t.maxListens == null ? null : Math.max(0, t.maxListens - listensOf(t)) } : {}),
  };
}

// Link previews (WhatsApp, Instagram, iMessage): absolute og:image/og:url and a title for the
// track or artist being shared. Pages use __OG_TITLE__, __OG_DESC__ and __ORIGIN__ placeholders.
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function servePageWithPreview(req, res, file, p) {
  fs.readFile(file, 'utf8', (err, html) => {
    if (err) return notFound(req, res);
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim().replace(/[^\w.:-]/g, '');
    let title = 'HypeMap: hear it before anyone else', desc = 'Unreleased tracks, blind tests, and the moments fans love.';
    let m;
    if ((m = /^\/t\/([\w-]+)$/.exec(p)) && db.tests[m[1]]) {
      const t = db.tests[m[1]], a = t.ownerId && db.users[t.ownerId];
      title = `${a ? a.name : t.artist} needs your ears: “${t.title}”`;
      desc = `Unreleased. Listen to ${t.versions.length} versions blind and help pick the one that comes out.`;
    } else if ((m = /^\/a\/([\w-]+)$/.exec(p)) && db.users[m[1]] && db.users[m[1]].role === 'artist') {
      title = `${db.users[m[1]].name} on HypeMap`;
      desc = 'Follow to hear their unreleased tracks before anyone else.';
    }
    const out = html.replaceAll('__ORIGIN__', `${proto}://${host}`).replaceAll('__OG_TITLE__', escHtml(title)).replaceAll('__OG_DESC__', escHtml(desc))
      .replaceAll('__OG_URL__', `${proto}://${host}${p}`);
    sendBody(req, res, 200, 'text/html; charset=utf-8', out, { 'Cache-Control': 'no-cache' });
  });
}

// Serves a file with HTTP Range support (needed for seeking audio, esp. Safari).
// ---------- static files: gzip, cache validation, HEAD, a friendly 404 ----------
// Text files are gzipped once and kept in memory (keyed by path + mtime): about 3x smaller on venue Wi-Fi.
// Every file gets an ETag, so a reload costs a tiny 304 instead of the whole file. HEAD answers like GET without a body.
const GZIP_TYPES = /^(text\/|application\/(javascript|json)|image\/svg)/;
const gzCache = new Map();
const wantsGzip = req => /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
function gzipped(key, buf) {
  let hit = gzCache.get(key);
  if (!hit) { hit = zlib.gzipSync(buf, { level: 9 }); if (gzCache.size > 200) gzCache.clear(); gzCache.set(key, hit); }
  return hit;
}
// Sends a body we already have (pages with link previews): gzip when it helps, nothing after the headers for HEAD
function sendBody(req, res, status, type, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  const zip = buf.length > 1024 && GZIP_TYPES.test(type) && wantsGzip(req);
  const out = zip ? zlib.gzipSync(buf) : buf;
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': out.length, ...(zip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}), ...headers });
  res.end(req.method === 'HEAD' ? undefined : out);
}
// Unknown page in a browser: our own 404 page (with a way back) instead of a bare "Not found"
function notFound(req, res) {
  if (/text\/html/.test(String(req.headers.accept || ''))) {
    return fs.readFile(path.join(PUBLIC_DIR, '404.html'), (err, html) => err
      ? (res.writeHead(404), res.end('Not found'))
      : sendBody(req, res, 404, 'text/html; charset=utf-8', html, { 'Cache-Control': 'no-cache' }));
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
}
function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound(req, res);
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const cache = res.getHeader('Cache-Control') ? {} : { 'Cache-Control': 'no-cache' }; // avatars set their own (immutable)
    const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    if (range) {
      let start = range[1] ? parseInt(range[1], 10) : st.size - parseInt(range[2], 10);
      let end = range[1] && range[2] ? parseInt(range[2], 10) : st.size - 1;
      if (isNaN(start) || start < 0) start = 0;
      end = Math.min(end, st.size - 1);
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', ETag: etag,
        'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, ...cache }); return res.end(); }
    if (GZIP_TYPES.test(type) && wantsGzip(req) && st.size > 1024 && st.size < 5 * 1024 * 1024) {
      return fs.readFile(file, (e, buf) => {
        if (e) return notFound(req, res);
        const gz = gzipped(`${file}:${st.mtimeMs}`, buf);
        res.writeHead(200, { 'Content-Type': type, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': gz.length, ETag: etag, ...cache });
        res.end(req.method === 'HEAD' ? undefined : gz);
      });
    }
    res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': st.size, ETag: etag, ...cache });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

// ---------- routes ----------
async function handle(req, res) {
  // Basic hardening for every response: no MIME sniffing, no framing by other sites, no full URLs (private keys) in Referer
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  const url = new URL(req.url, 'http://localhost');
  const me = currentUser(req);
  const p = url.pathname;
  let m;

  // Create a test: { title, artist, question?, versionCount (2-3) }
  if (req.method === 'POST' && p === '/api/tests') {
    if (overLimit('tests', req, me)) return tooMany(res, 'new tests');
    const r = createTest(me, await readJson(req));
    return send(res, r.status, r.body);
  }


  // Upload audio for one version (raw body, Content-Type audio/*). ?key=ADMIN&duration=SECONDS
  if (req.method === 'PUT' && (m = /^\/api\/tests\/([\w-]+)\/versions\/(\d)\/audio$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url, me);
    const v = test.versions[+m[2]];
    if (!v) return send(res, 404, { error: 'No such version' });
    const ext = AUDIO_EXT[(req.headers['content-type'] || '').split(';')[0].trim()];
    if (!ext) return send(res, 415, { error: 'Upload an audio file (mp3, wav, m4a, ogg, webm, flac)' });
    if (overLimit('uploads', req, me)) return tooMany(res, 'uploads');
    const buf = await readBody(req, MAX_AUDIO_BYTES);
    // cap all versions of one test together (replacing a version doesn't count the old file)
    const others = test.versions.reduce((sum, o, i) => {
      if (i === +m[2] || !o.file) return sum;
      try { return sum + fs.statSync(path.join(UPLOAD_DIR, o.file)).size; } catch { return sum; }
    }, 0);
    if (others + buf.length > MAX_TEST_BYTES) return send(res, 413, { error: `All versions together can be at most ${Math.round(MAX_TEST_BYTES / 1048576)} MB` });
    const file = `${test.id}_${m[2]}_${newId(3)}${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
    if (v.file) fs.rm(path.join(UPLOAD_DIR, v.file), () => {});
    v.file = file;
    const d = parseFloat(url.searchParams.get('duration'));
    v.duration = isFinite(d) && d > 0 ? Math.round(d * 10) / 10 : null;
    save();
    return send(res, 200, { ok: true, version: v });
  }

  // Public test info (what fans see — no labels, so the test stays blind)
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)$/.exec(p))) {
    const test = db.tests[m[1]];
    if (!test) return send(res, 404, { error: 'Test not found' });
    let fan = parseCookies(req)[FAN_COOKIE];
    if (!validFanId(fan)) { fan = newId(12); res.setHeader('Set-Cookie', fanCookie(fan)); }
    // also true when this account already voted from another device
    const alreadyVoted = (db.sessions[test.id] || []).some(s => s.fanId === fan || (me && s.userId === me.id));
    const qFan = url.searchParams.get('fan');
    const fanKey = me ? `u:${me.id}` : `f:${validFanId(qFan) ? qFan : fan}`;
    return send(res, 200, { ...publicTest(test, { me, fanKey }), alreadyVoted }); // no review counts for fans: numbers are the artist's
  }

  // Fan submits a listening session
  // { events: [{v, t, type: 'love'|'drop'}], reached: {v: seconds}, ranking: [v, ...] (best first) | favorite: v }
  if (req.method === 'POST' && (m = /^\/api\/tests\/([\w-]+)\/sessions$/.exec(p))) {
    const test = db.tests[m[1]];
    if (!test) return send(res, 404, { error: 'Test not found' });
    const b = await readJson(req);
    // Anti-spam: one session per fan per test. The fan id comes from the page
    // (localStorage) or, if missing, from the cookie set on a previous visit.
    const cookieFan = parseCookies(req)[FAN_COOKIE];
    const fanId = validFanId(b.fanId) ? b.fanId : validFanId(cookieFan) ? cookieFan : null;
    if (!fanId) return send(res, 400, { error: 'Missing fan id. Reload the page and try again.' });
    const ids = [fanId, cookieFan].filter(validFanId);
    // One vote per account too: a logged-in fan can't vote again from another phone or browser
    if ((db.sessions[test.id] || []).some(s => ids.includes(s.fanId) || (me && s.userId === me.id)))
      return send(res, 409, { error: 'You already sent feedback for this track. Thank you!', duplicate: true });
    const nv = test.versions.length;
    // ranking: every version index exactly once, best first. favorite = ranking[0] (old clients send only favorite)
    let ranking = null;
    if (b.ranking != null) {
      const r = b.ranking;
      const ok = Array.isArray(r) && r.length === nv && r.every(x => Number.isInteger(x) && x >= 0 && x < nv) && new Set(r).size === nv;
      if (!ok) return send(res, 400, { error: `ranking must list every version (0 to ${nv - 1}) exactly once, best first` });
      ranking = r.slice();
    }
    const events = (Array.isArray(b.events) ? b.events : []).slice(0, 2000)
      .filter(e => Number.isInteger(e.v) && e.v >= 0 && e.v < nv && isFinite(e.t) && e.t >= 0 && ['love', 'drop'].includes(e.type))
      .map(e => ({ v: e.v, t: Math.round(e.t * 10) / 10, type: e.type }));
    const reached = {};
    for (let i = 0; i < nv; i++) { const r = parseFloat((b.reached || {})[i]); if (isFinite(r) && r >= 0) reached[i] = r; }
    const favorite = ranking ? ranking[0] : Number.isInteger(b.favorite) && b.favorite >= 0 && b.favorite < nv ? b.favorite : null;
    // Ratings per criterion (1-5) for each version: { v: { hook, vocals, production, vibe } }
    const ratings = {};
    for (let i = 0; i < nv; i++) {
      const r = (b.ratings || {})[i]; if (!r || typeof r !== 'object') continue;
      const clean = {};
      for (const c of criteriaFor(test)) if (Number.isInteger(r[c.key]) && r[c.key] >= 1 && r[c.key] <= 5) clean[c.key] = r[c.key];
      if (Object.keys(clean).length) ratings[i] = clean;
    }
    // Comments pinned to a second of a version: [{ v, t, text, tag }]
    const notes = (Array.isArray(b.notes) ? b.notes : []).slice(0, 30)
      .filter(n => n && Number.isInteger(n.v) && n.v >= 0 && n.v < nv && isFinite(n.t) && n.t >= 0)
      .map(n => ({ v: n.v, t: Math.round(n.t * 10) / 10, text: String(n.text || '').trim().slice(0, 140),
        tag: typeof n.tag === 'string' && /^[a-z-]{2,20}$/.test(n.tag) ? n.tag : null }))
      .filter(n => n.text || n.tag);
    const session = { id: newId(), at: Date.now(), fanId, userId: me ? me.id : null, events, reached, favorite, ranking, ratings, notes,
      fan: String(b.fan || '').slice(0, 60) };
    // points scaled by the quality of the answer (never by the opinion); quality is kept for the statistics
    const result = RW.trackPoints(test, session, { isOwn: !!me && me.id === test.ownerId, earnedToday: me ? earnedToday(me.id) : 0 });
    session.quality = { score: result.quality, flags: result.flags };
    session.follower = !!(me && test.ownerId && follows(me.id, test.ownerId));
    const fanKey = me ? `u:${me.id}` : `f:${fanId}`, started = (test.listens || []).find(l => l.fanKey === fanKey);
    session.trust = sessionTrust(test, session, started && started.at);
    db.sessions[test.id].push(session);
    const points = award(me, 'track', test.id, result, `Track test: ${test.title}`);
    save();
    broadcast(test.id);
    res.setHeader('Set-Cookie', fanCookie(fanId));
    return send(res, 201, { ok: true, points }); // no counts for fans
  }

  // CSV export of every tap (plus how far each fan got and their vote), for the artist
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/export\.csv$/.exec(p))) {
    const test = db.tests[m[1]]; requireStats(test, url, me);
    const rows = [['session_id', 'submitted_at', 'version_idx', 'version_label', 'type', 'seconds']];
    const label = v => test.versions[v] ? test.versions[v].label : '';
    for (const s of db.sessions[test.id] || []) {
      const at = new Date(s.at).toISOString();
      for (const e of s.events) rows.push([s.id, at, e.v, label(e.v), e.type, e.t]);
      for (const [v, sec] of Object.entries(s.reached || {}))
        rows.push([s.id, at, +v, label(+v), 'reached', Math.round(sec * 10) / 10]);
      if (s.favorite != null) rows.push([s.id, at, s.favorite, label(s.favorite), 'favorite', '']);
    }
    const name = `hypemap-${test.title.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || test.id}.csv`;
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"` });
    return res.end('﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }

  // What a fan sees after voting: real names of the versions, how everyone voted, their taste badge
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/reveal$/.exec(p))) {
    const test = db.tests[m[1]];
    if (!test) return send(res, 404, { error: 'Test not found' });
    const sessions = db.sessions[test.id] || [];
    const fan = url.searchParams.get('fan'), cookieFan = parseCookies(req)[FAN_COOKIE];
    const mine = sessions.find(s => (s.fanId && (s.fanId === fan || s.fanId === cookieFan)) || (me && s.userId === me.id));
    if (!mine) return send(res, 403, { error: 'Vote first to see the results' });
    return send(res, 200, fanReveal(test, sessions, mine));
  }

  // Statistics for the artist: rater-corrected ratings with CIs, significance tests, notes + sentiment
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/stats$/.exec(p))) {
    const test = db.tests[m[1]]; requireStats(test, url, me);
    const all = db.sessions[test.id] || [], { sessions, lens } = applyLens(test, url.searchParams.get('all') === '1' ? all : trusted(all), url);
    return send(res, 200, { ...analyze(test, sessions), lens });
  }

  // Delete a test (artist only): removes its sessions and audio files
  if (req.method === 'DELETE' && (m = /^\/api\/tests\/([\w-]+)$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url, me);
    // an artist's preview: only that artist, logged in (like the statistics); a key link that got passed around can't delete it
    if (test.ownerId && !(me && me.id === test.ownerId)) return send(res, me ? 403 : 401, { error: 'Log in as the artist to delete this preview.' });
    for (const v of test.versions) if (v.file) fs.rm(path.join(UPLOAD_DIR, v.file), () => {});
    delete db.tests[test.id]; delete db.sessions[test.id]; save();
    return send(res, 200, { ok: true });
  }

  // ---------- live shows (concert reviews) ----------
  // Create: { artist, venue, date?, setlist: [titles] } -> { id, adminKey, code }
  if (req.method === 'POST' && p === '/api/concerts') {
    const r = createConcert(me, await readJson(req));
    return send(res, r.status, r.body);
  }

  if (req.method === 'GET' && (m = /^\/api\/concerts\/([\w-]+)$/.exec(p))) {
    const c = db.concerts[m[1]];
    if (!c) return send(res, 404, { error: 'Show not found' });
    let fan = parseCookies(req)[FAN_COOKIE];
    if (!validFanId(fan)) { fan = newId(12); res.setHeader('Set-Cookie', fanCookie(fan)); }
    const reviews = db.concertReviews[c.id] || [];
    return send(res, 200, { id: c.id, artist: c.artist, venue: c.venue, date: c.date, setlist: c.setlist,
      alreadyReviewed: reviews.some(r => r.fanId === fan),
      criteria: SHOW_CRITERIA, songTags: SONG_TAGS });
  }
  // Fan review: { fanId, code, songs: { i: { score, tags[] } }, criteria: {sound, energy, setlist, crowd}, comment }
  if (req.method === 'POST' && (m = /^\/api\/concerts\/([\w-]+)\/reviews$/.exec(p))) {
    const c = db.concerts[m[1]];
    if (!c) return send(res, 404, { error: 'Show not found' });
    const b = await readJson(req);
    const guessKey = `${c.id}|${clientIp(req)}`;
    if (codeLimit.blocked(guessKey)) return send(res, 429, { error: 'Too many wrong codes. Try again later.', rateLimited: true });
    if (String(b.code || '').trim() !== c.code) { codeLimit.fail(guessKey); return send(res, 403, { error: 'Wrong show code. It is on the screen at the venue.', badCode: true }); }
    const cookieFan = parseCookies(req)[FAN_COOKIE];
    const fanId = validFanId(b.fanId) ? b.fanId : validFanId(cookieFan) ? cookieFan : null;
    if (!fanId) return send(res, 400, { error: 'Missing fan id. Reload the page and try again.' });
    const ids = [fanId, cookieFan].filter(validFanId), list = db.concertReviews[c.id];
    if (list.some(r => ids.includes(r.fanId) || (me && r.userId === me.id))) return send(res, 409, { error: 'You already reviewed this show. Thank you!', duplicate: true });
    const songs = {};
    for (const [k, s] of Object.entries(b.songs || {})) {
      const i = +k; if (!(Number.isInteger(i) && i >= 0 && i < c.setlist.length) || !s) continue;
      if (!(Number.isInteger(s.score) && s.score >= 1 && s.score <= 5)) continue;
      songs[i] = { score: s.score, tags: (Array.isArray(s.tags) ? s.tags : []).filter(t => SONG_TAGS[t]).slice(0, 4) };
    }
    const criteria = {};
    for (const k of SHOW_CRITERIA) { const x = (b.criteria || {})[k.key]; if (Number.isInteger(x) && x >= 1 && x <= 5) criteria[k.key] = x; }
    if (!Object.keys(songs).length && !Object.keys(criteria).length) return send(res, 400, { error: 'Rate at least one song or the show' });
    const review = { id: newId(), at: Date.now(), fanId, userId: me ? me.id : null, songs, criteria, comment: String(b.comment || '').trim().slice(0, 280) };
    const result = RW.concertPoints(c, review, { isOwn: !!me && me.id === c.ownerId, earnedToday: me ? earnedToday(me.id) : 0 });
    review.quality = { score: result.quality, flags: result.flags };
    list.push(review);
    const points = award(me, 'concert', c.id, result, `Concert review: ${c.artist} @ ${c.venue}`);
    save(); broadcast('concert:' + c.id);
    res.setHeader('Set-Cookie', fanCookie(fanId));
    return send(res, 201, { ok: true, points }); // no counts for fans
  }
  // Check the show code as soon as the fan types 4 digits (for instant feedback); wrong guesses are limited
  if (req.method === 'POST' && (m = /^\/api\/concerts\/([\w-]+)\/check-code$/.exec(p))) {
    const c = db.concerts[m[1]];
    if (!c) return send(res, 404, { error: 'Show not found' });
    const b = await readJson(req);
    const guessKey = `${c.id}|${clientIp(req)}`;
    if (codeLimit.blocked(guessKey)) return send(res, 429, { error: 'Too many wrong codes. Try again later.', rateLimited: true });
    const ok = String(b.code || '').trim() === c.code;
    if (!ok) codeLimit.fail(guessKey);
    return send(res, 200, { ok });
  }

  if (req.method === 'GET' && (m = /^\/api\/concerts\/([\w-]+)\/results$/.exec(p))) {
    const c = db.concerts[m[1]]; requireStats(c, url, me);
    const reviews = db.concertReviews[c.id] || [];
    return send(res, 200, { concert: { id: c.id, artist: c.artist, venue: c.venue, date: c.date, setlist: c.setlist, code: c.code },
      ...analyzeConcert(c, reviews), reviewsFromAccounts: reviews.filter(r => r.userId).length });
  }

  // ---------- accounts ----------
  if (req.method === 'POST' && p === '/api/auth/register') {
    const v = A.validateRegistration(await readJson(req));
    if (!v.error && overLimit('register', req, null)) return tooMany(res, 'new accounts');
    if (v.error) return send(res, 400, { error: v.error });
    if (Object.values(db.users).some(u => u.email === v.email)) return send(res, 409, { error: 'An account with this email already exists. Log in instead.' });
    const { hash, salt } = await A.hashPassword(v.password);
    const user = { id: newId(), role: v.role, email: v.email, name: v.name, bio: '', passwordHash: hash, passwordSalt: salt, createdAt: Date.now() };
    db.users[user.id] = user;
    startSession(res, req, user); save();
    return send(res, 201, { user: userJson(user, true) });
  }
  if (req.method === 'POST' && p === '/api/auth/login') {
    const b = await readJson(req);
    const email = String(b.email || '').trim().toLowerCase();
    if (loginLimit.blocked(email)) return send(res, 429, { error: 'Too many failed attempts. Try again in 15 minutes.' });
    const user = Object.values(db.users).find(u => u.email === email);
    const ok = user ? await A.verifyPassword(String(b.password || ''), user.passwordHash, user.passwordSalt)
      : (await A.hashPassword('timing-equaliser'), false);
    if (!ok) { loginLimit.fail(email); return send(res, 401, { error: 'Wrong email or password' }); }
    loginLimit.reset(email);
    startSession(res, req, user); save();
    return send(res, 200, { user: userJson(user, true) });
  }
  if (req.method === 'POST' && p === '/api/auth/logout') {
    const token = parseCookies(req).hm_session;
    if (token && db.authSessions[token]) { delete db.authSessions[token]; save(); }
    res.setHeader('Set-Cookie', A.clearSessionCookie(isHttps(req)));
    return send(res, 200, { ok: true });
  }
  // Profile photo. Body: the image itself (the page crops it to a square and shrinks it first).
  if (p === '/api/me/avatar' && (req.method === 'PUT' || req.method === 'DELETE')) {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (req.method === 'PUT') {
      if (!/^image\/(png|jpeg|webp)$/.test((req.headers['content-type'] || '').split(';')[0].trim()))
        return send(res, 415, { error: 'Upload a PNG, JPEG or WebP image' });
      if (overLimit('uploads', req, me)) return tooMany(res, 'uploads');
      const buf = await readBody(req, MAX_AVATAR_BYTES);
      const ext = imageType(buf);
      if (!ext) return send(res, 415, { error: 'That file is not a PNG, JPEG or WebP image' });
      const file = `${me.id}_${newId(4)}${ext}`;
      fs.writeFileSync(path.join(AVATAR_DIR, file), buf);
      if (me.avatar) fs.rm(path.join(AVATAR_DIR, me.avatar), () => {});
      me.avatar = file;
    } else {
      if (me.avatar) fs.rm(path.join(AVATAR_DIR, me.avatar), () => {});
      delete me.avatar;
    }
    save();
    return send(res, 200, { user: userJson(me, true) });
  }
  if (p === '/api/me' && (req.method === 'GET' || req.method === 'PATCH')) {
    if (!me && req.method === 'GET') return send(res, 200, { user: null }); // logged out is a normal state, not an error
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (req.method === 'PATCH') {
      const b = await readJson(req);
      if (b.name != null) {
        const name = String(b.name).trim().replace(/\s+/g, ' ').slice(0, 80);
        if (!name) return send(res, 400, { error: 'Name cannot be empty' });
        me.name = name;
      }
      if (b.bio != null) me.bio = String(b.bio).trim().slice(0, 280);
      if (b.genres != null) { const g = G.parseGenres(b.genres, me.role); if (!g.ok) return send(res, 400, { error: g.error }); me.genres = g.value; }
      save();
    }
    return send(res, 200, { user: userJson(me, true) });
  }

  // ---------- artists, follows, feed ----------
  if (req.method === 'GET' && p === '/api/artists') {
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const list = Object.values(db.users).filter(u => u.role === 'artist' && (!q || u.name.toLowerCase().includes(q)))
      .map(u => ({ ...userJson(u), followers: followersOf(u.id), previews: testsOwnedBy(u.id).filter(t => isReady(t) && canAccess(t, me)).length }))
      .sort((a, b) => b.followers - a.followers || a.name.localeCompare(b.name)).slice(0, 20);
    return send(res, 200, list);
  }
  if (req.method === 'GET' && (m = /^\/api\/artists\/([\w-]+)$/.exec(p))) {
    const a = db.users[m[1]];
    if (!a || a.role !== 'artist') return send(res, 404, { error: 'Artist not found' });
    const previews = testsOwnedBy(a.id).filter(t => isReady(t) && canAccess(t, me)).map(t => ({ ...previewJson(t), mine: myStatus(t, me) }))
      .sort((x, y) => y.publishedAt - x.publishedAt);
    // a few followers' photos for the "Followed by" avatar group (photos only, no names), newest followers first
    const followerFaces = Object.entries(db.follows).filter(([, list]) => list.includes(a.id)).map(([uid]) => db.users[uid])
      .filter(u => u && u.avatar).slice(-5).reverse().map(u => avatarUrl(u));
    return send(res, 200, { artist: userJson(a), followers: followersOf(a.id), following: !!me && follows(me.id, a.id), previews, followerFaces });
  }
  if ((req.method === 'POST' || req.method === 'DELETE') && (m = /^\/api\/artists\/([\w-]+)\/follow$/.exec(p))) {
    if (!me) return send(res, 401, { error: 'Log in to follow artists' });
    if (me.role !== 'listener') return send(res, 403, { error: 'Only listeners can follow artists' });
    const a = db.users[m[1]];
    if (!a || a.role !== 'artist') return send(res, 404, { error: 'Artist not found' });
    const list = db.follows[me.id] || [];
    db.follows[me.id] = req.method === 'POST' ? [...new Set([...list, a.id])] : list.filter(x => x !== a.id);
    save();
    return send(res, 200, { following: req.method === 'POST', followers: followersOf(a.id) });
  }
  // The genre list (labels for the chips) and "who to follow" for a listener, based on genres
  if (req.method === 'GET' && p === '/api/genres') return send(res, 200, { genres: G.GENRES, max: G.MAX });
  if (req.method === 'GET' && p === '/api/me/recommendations') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (me.role !== 'listener') return send(res, 403, { error: 'Recommendations are for listeners' });
    const recs = G.recommend({ users: db.users, follows: db.follows, me, followersOf });
    return send(res, 200, recs.map(r => ({ ...userJson(r.artist), followers: r.followers, because: r.because,
      previews: testsOwnedBy(r.artist.id).filter(t => isReady(t) && canAccess(t, me)).length })));
  }
  if (req.method === 'GET' && p === '/api/feed') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (me.role !== 'listener') return send(res, 403, { error: 'The feed is for listeners' });
    const key = `u:${me.id}`, followed = new Set(db.follows[me.id] || []);
    const items = Object.values(db.tests).filter(t => t.ownerId && followed.has(t.ownerId) && isReady(t) && canAccess(t, me))
      .map(t => ({ ...previewJson(t), heard: (t.listens || []).some(l => l.fanKey === key), mine: myStatus(t, me) }))
      .sort((a, b) => (a.expired - b.expired) || (b.publishedAt - a.publishedAt));
    return send(res, 200, items);
  }
  if (req.method === 'GET' && p === '/api/me/previews') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (me.role !== 'artist') return send(res, 403, { error: 'Only artists have previews' });
    // owner only: which versions still have no audio (studio shows "Upload incomplete" with a retry)
    const items = testsOwnedBy(me.id).map(t => ({ ...previewJson(t), dashboardUrl: `/d/${t.id}?key=${t.adminKey}`,
      fanUrl: `/t/${t.id}`, sessions: (db.sessions[t.id] || []).length,
      versionLabels: t.versions.map(v => v.label), missing: t.versions.map((v, i) => (v.file ? null : i)).filter(i => i !== null) }))
      .sort((a, b) => b.publishedAt - a.publishedAt);
    return send(res, 200, items);
  }

  // Who started this preview (owner or ?key=): followers by name, everyone else only as counts.
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/listeners$/.exec(p))) {
    const t = db.tests[m[1]]; requireStats(t, url, me);
    const listens = t.listens || [];
    const followers = [];
    let otherAccounts = 0, anonymous = 0;
    for (const l of listens) {
      const u = l.fanKey.startsWith('u:') && db.users[l.fanKey.slice(2)];
      if (!u) { anonymous++; continue; }
      if (t.ownerId && follows(u.id, t.ownerId)) followers.push({ id: u.id, name: u.name, avatarUrl: avatarUrl(u), at: l.at });
      else otherAccounts++;
    }
    followers.sort((a, b) => b.at - a.at);
    return send(res, 200, { total: listens.length, followers, otherAccounts, anonymous,
      followersTotal: t.ownerId ? followersOf(t.ownerId) : 0 });
  }

  // Owner edits a preview: { maxListens?, visibility?, title?, criteria? }. Raising the limit re-opens an expired preview.
  if (req.method === 'PATCH' && (m = /^\/api\/tests\/([\w-]+)$/.exec(p))) {
    const t = db.tests[m[1]];
    if (!t) return send(res, 404, { error: 'Test not found' });
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (me.id !== t.ownerId) return send(res, 403, { error: 'Only the artist who owns this preview can change it' });
    const b = await readJson(req);
    if ('maxListens' in b) { const ml = parseMaxListens(b.maxListens); if (!ml.ok) return send(res, 400, { error: 'maxListens must be a whole number from 1 to 10000, or null' }); t.maxListens = ml.value; }
    if (b.visibility != null) { if (!['link', 'followers'].includes(b.visibility)) return send(res, 400, { error: "visibility must be 'link' or 'followers'" }); t.visibility = b.visibility; }
    if (b.title != null) { const title = String(b.title).trim().slice(0, 120); if (!title) return send(res, 400, { error: 'Title cannot be empty' }); t.title = title; }
    if (b.criteria != null) { const cr = parseCriteria(b.criteria); if (!cr.ok) return send(res, 400, { error: CRITERIA_ERROR }); t.criteria = cr.value; }
    if (b.genres != null) { const g = G.parseGenres(b.genres, 'artist'); if (!g.ok) return send(res, 400, { error: g.error }); t.genres = g.value; }
    save();
    return send(res, 200, previewJson(t));
  }

  // A fan starts listening: counts one listen per distinct listener, hands out signed audio urls.
  if (req.method === 'POST' && (m = /^\/api\/tests\/([\w-]+)\/start$/.exec(p))) {
    const t = db.tests[m[1]];
    if (!t) return send(res, 404, { error: 'Test not found' });
    const b = await readJson(req);
    if (!isReady(t)) return send(res, 409, { error: 'This preview is not ready yet. The artist is still uploading it.', notReady: true, reason: 'not-ready' });
    if (!canAccess(t, me)) return send(res, 403, { error: 'This preview is for followers only. Log in and follow the artist to listen.', reason: me ? 'not-following' : 'login' });
    let fanKey;
    if (me) fanKey = `u:${me.id}`;
    else {
      let fan = validFanId(b.fanId) ? b.fanId : parseCookies(req)[FAN_COOKIE];
      if (!validFanId(fan)) { fan = newId(12); res.setHeader('Set-Cookie', fanCookie(fan)); }
      fanKey = `f:${fan}`;
    }
    const isOwner = !!me && me.id === t.ownerId;
    t.listens = t.listens || [];
    const already = t.listens.some(l => l.fanKey === fanKey);
    if (!isOwner && !already) {
      if (isExpired(t)) return send(res, 410, { error: 'This preview has expired. The artist only let the first fans hear it.', expired: true });
      const ago = parseFloat(b.startedAgoSec);
      t.listens.push({ fanKey, at: Date.now() - (isFinite(ago) && ago > 0 && ago < 86400 && seedAllowed(req) ? ago * 1000 : 0) }); save();
    }
    const audio = t.versions.map(v => !v.file ? null : t.ownerId ? `/audio/${v.file}?t=${A.signAudio(AUDIO_SECRET, v.file, fanKey)}` : `/audio/${v.file}`);
    return send(res, 200, { listensLeft: t.maxListens == null ? null : Math.max(0, t.maxListens - listensOf(t)), audio });
  }

  // A fan's tap while listening, relayed live to the artist's dashboard / projector (fire and forget)
  if (req.method === 'POST' && (m = /^\/api\/tests\/([\w-]+)\/tap$/.exec(p))) {
    const t = db.tests[m[1]];
    if (!t) return send(res, 404, { error: 'Test not found' });
    const b = await readJson(req);
    const fan = me ? null : (validFanId(b.fanId) ? b.fanId : parseCookies(req)[FAN_COOKIE]);
    const fanKey = me ? `u:${me.id}` : validFanId(fan) ? `f:${fan}` : null;
    const v = b.v, sec = parseFloat(b.t);
    if (!fanKey || !Number.isInteger(v) || v < 0 || v >= t.versions.length || !isFinite(sec) || sec < 0 || !['love', 'drop'].includes(b.type))
      return send(res, 400, { error: 'Bad tap' });
    if (!(t.listens || []).some(l => l.fanKey === fanKey)) return send(res, 403, { error: 'Press play first' });
    const k = `${t.id}|${fanKey}`, now = Date.now();
    if (now - (tapGate.get(k) || 0) < 350) return send(res, 429, { error: 'Slow down' });
    tapGate.set(k, now); if (tapGate.size > 5000) tapGate.clear();
    broadcastTap(t.id, fanKey, { v, t: Math.round(sec * 10) / 10, type: b.type });
    res.writeHead(204); return res.end();
  }

  // Song sections the artist marks on a version (Intro, Verse, Chorus…): { version, sections: [{ at: seconds, name }] }
  if (req.method === 'PUT' && (m = /^\/api\/tests\/([\w-]+)\/sections$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url, me);
    const b = await readJson(req), v = b.version;
    if (!Number.isInteger(v) || v < 0 || v >= test.versions.length) return send(res, 400, { error: 'Pick a version' });
    if (!Array.isArray(b.sections) || b.sections.length > 16) return send(res, 400, { error: 'Up to 16 sections' });
    const dur = test.versions[v].duration || 3600, seen = new Set(), clean = [];
    for (const x of b.sections) {
      const at = Math.round(parseFloat(x && x.at) * 10) / 10, name = String((x && x.name) || '').replace(/\s+/g, ' ').trim().slice(0, 24);
      if (!isFinite(at) || at < 0 || at >= dur || !name) return send(res, 400, { error: 'Each section needs a name and a start inside the track' });
      if (seen.has(at)) continue; seen.add(at); clean.push({ at, name });
    }
    test.versions[v].sections = clean.sort((a, b2) => a.at - b2.at);
    save();
    return send(res, 200, { version: v, sections: test.versions[v].sections });
  }

  // "You called it": the artist says which version they released; fans who ranked it #1 (in a review we trust)
  // get bonus points and a note in their feed. Once per preview.
  if (req.method === 'POST' && (m = /^\/api\/tests\/([\w-]+)\/release$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url, me);
    if (test.released) return send(res, 409, { error: 'You already told fans which version came out', released: test.released });
    const b = await readJson(req), v = b.version;
    if (!Number.isInteger(v) || v < 0 || v >= test.versions.length) return send(res, 400, { error: 'Pick the version you released' });
    const label = test.versions[v].label, artist = (db.users[test.ownerId] || {}).name || test.artist;
    let calledIt = 0;
    const seen = new Set();
    for (const x of db.sessions[test.id] || []) {
      const pick = x.ranking ? x.ranking[0] : x.favorite;
      if (pick !== v || !x.userId || seen.has(x.userId) || trustOf(x) < TRUST_MIN) continue;
      const u = db.users[x.userId]; if (!u || u.role !== 'listener') continue;
      seen.add(x.userId); calledIt++;
      ledger(u.id).push({ id: newId(), at: Date.now(), kind: 'called-it', ref: test.id, points: CALLED_IT_POINTS, note: `You called it: ${test.title}` });
      (db.news[u.id] = db.news[u.id] || []).push({ id: newId(), kind: 'called-it', at: Date.now(), testId: test.id, title: test.title, artist, label, points: CALLED_IT_POINTS, seen: false });
    }
    test.released = { v, at: Date.now(), calledIt };
    save();
    return send(res, 200, { released: test.released, label, calledIt, points: CALLED_IT_POINTS });
  }
  // the fan's news ("you called it"), newest first; POST .../seen marks them read
  if (req.method === 'GET' && p === '/api/me/news') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    return send(res, 200, (db.news[me.id] || []).slice().reverse().slice(0, 20));
  }
  if (req.method === 'POST' && p === '/api/me/news/seen') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    for (const n of db.news[me.id] || []) n.seen = true;
    save(); return send(res, 200, { ok: true });
  }

  // QR code generated on our own server (no outside service sees the links or show codes)
  if (req.method === 'GET' && p === '/qr.svg') {
    const data = String(url.searchParams.get('data') || '').slice(0, 300);
    if (!data) return send(res, 400, { error: 'data is required' });
    let svg;
    try { svg = qrSvg(data); } catch (e) { return send(res, 400, { error: e.message }); }
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
    return res.end(svg);
  }

  // ---------- rewards: points, ticket offers, vouchers (docs/rewards-spec.md) ----------
  if (req.method === 'GET' && p === '/api/me/points') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    const balance = balanceOf(me.id), mine = new Set(Object.values(db.vouchers).filter(v => v.userId === me.id && v.status !== 'cancelled').map(v => v.rewardId));
    const next = Object.values(db.rewards).filter(r => rewardOpen(r) && !mine.has(r.id)).sort((a, b) => a.cost - b.cost)[0];
    return send(res, 200, { balance, today: earnedToday(me.id), dailyCap: RW.DAILY_CAP,
      history: [...(db.points[me.id] || [])].reverse().slice(0, 50),
      next: next ? { reward: rewardJson(next), missing: Math.max(0, next.cost - balance) } : null });
  }
  if (req.method === 'GET' && p === '/api/rewards') {
    const artist = url.searchParams.get('artist');
    const list = Object.values(db.rewards).filter(r => rewardOpen(r) && (!artist || r.ownerId === artist))
      .sort((a, b) => a.cost - b.cost).map(rewardJson);
    return send(res, 200, list);
  }
  if (req.method === 'GET' && p === '/api/me/concerts') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (me.role !== 'artist') return send(res, 403, { error: 'Only artists have shows' });
    return send(res, 200, myConcerts(me.id).sort((a, b) => b.createdAt - a.createdAt).map(c => ({ id: c.id, artist: c.artist, venue: c.venue,
      date: c.date, reviews: (db.concertReviews[c.id] || []).length, dashboardUrl: `/cd/${c.id}?key=${c.adminKey}` })));
  }
  if (req.method === 'POST' && p === '/api/rewards') {
    const r = createReward(me, await readJson(req));
    return send(res, r.status, r.body);
  }

  if (req.method === 'PATCH' && (m = /^\/api\/rewards\/([\w-]+)$/.exec(p))) {
    const r = db.rewards[m[1]];
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (!r || r.ownerId !== me.id) return send(res, 404, { error: 'Reward not found' });
    const b = await readJson(req);
    if (b.stock != null) { const n = Number(b.stock); if (!(Number.isInteger(n) && n >= r.claimed && n <= 500)) return send(res, 400, { error: `stock must be from ${r.claimed} (already claimed) to 500` }); r.stock = n; }
    if (b.cost != null) { const n = Number(b.cost); if (!(Number.isInteger(n) && n >= 20 && n <= 1000)) return send(res, 400, { error: 'cost must be a whole number from 20 to 1000' }); r.cost = n; }
    if (b.active != null) r.active = !!b.active;
    save();
    return send(res, 200, myRewardJson(r));
  }
  if (req.method === 'GET' && p === '/api/me/rewards') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (me.role !== 'artist') return send(res, 403, { error: 'Only artists offer rewards' });
    return send(res, 200, Object.values(db.rewards).filter(r => r.ownerId === me.id).sort((a, b) => b.createdAt - a.createdAt).map(myRewardJson));
  }
  if (req.method === 'POST' && (m = /^\/api\/rewards\/([\w-]+)\/claim$/.exec(p))) {
    if (!me) return send(res, 401, { error: 'Log in to claim rewards' });
    if (me.role !== 'listener') return send(res, 403, { error: 'Only listeners can claim rewards' });
    const r = db.rewards[m[1]];
    if (!r) return send(res, 404, { error: 'Reward not found' });
    // all checks and writes below happen in one tick (no await), so two fans can't get the last ticket
    if (!rewardOpen(r)) return send(res, 410, { error: rewardLeft(r) === 0 ? 'All tickets are gone' : 'This reward has ended' });
    if (Object.values(db.vouchers).some(v => v.rewardId === r.id && v.userId === me.id && v.status !== 'cancelled'))
      return send(res, 409, { error: 'You already have a ticket for this' });
    const balance = balanceOf(me.id);
    if (balance < r.cost) return send(res, 402, { error: `You need ${r.cost - balance} more points`, missing: r.cost - balance, balance });
    const code = RW.voucherCode(c => !!db.vouchers[c]);
    const v = { code, rewardId: r.id, userId: me.id, status: 'issued', issuedAt: Date.now() };
    db.vouchers[code] = v; r.claimed++;
    ledger(me.id).push({ id: newId(), at: Date.now(), kind: 'claim', ref: code, points: -r.cost, note: `Claimed: ${r.title}` });
    save();
    return send(res, 201, { voucher: voucherJson(v), qr: voucherQr(req, code), balance: balanceOf(me.id) });
  }
  if (req.method === 'GET' && p === '/api/me/vouchers') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    return send(res, 200, Object.values(db.vouchers).filter(v => v.userId === me.id).sort((a, b) => b.issuedAt - a.issuedAt)
      .map(v => ({ ...voucherJson(v), qr: voucherQr(req, v.code) })));
  }
  // The artist's loyal fans, to hand out tickets by hand
  if (req.method === 'GET' && p === '/api/me/fans') {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    if (me.role !== 'artist') return send(res, 403, { error: 'Only artists have fans here' });
    return send(res, 200, loyalFans(me.id));
  }
  // The artist gives one of their tickets to a fan (no points needed): { userId }
  if (req.method === 'POST' && (m = /^\/api\/rewards\/([\w-]+)\/give$/.exec(p))) {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    const r = db.rewards[m[1]];
    if (!r || r.ownerId !== me.id) return send(res, 404, { error: 'Reward not found' });
    const b = await readJson(req), fanUser = db.users[String(b.userId || '')];
    if (!fanUser || fanUser.role !== 'listener') return send(res, 400, { error: 'Pick a fan account' });
    if (rewardLeft(r) <= 0) return send(res, 410, { error: 'No tickets left in this batch. Add more first.' });
    if (Object.values(db.vouchers).some(v => v.rewardId === r.id && v.userId === fanUser.id && v.status !== 'cancelled'))
      return send(res, 409, { error: `${fanUser.name} already has this ticket` });
    const code = RW.voucherCode(c => !!db.vouchers[c]);
    const v = { code, rewardId: r.id, userId: fanUser.id, status: 'issued', gifted: true, issuedAt: Date.now() };
    db.vouchers[code] = v; r.claimed++; save();
    return send(res, 201, { voucher: { ...voucherJson(v), qr: voucherQr(req, code) }, userName: fanUser.name, reward: myRewardJson(r) });
  }
  // redeem: the artist checks the ticket in at the door (once); revoke: the artist takes it back (points refunded
  // if the fan paid); cancel: the fan gives it back
  if (req.method === 'POST' && (m = /^\/api\/vouchers\/([\w-]+)\/(redeem|revoke|cancel)$/.exec(p))) {
    if (!me) return send(res, 401, { error: 'Not logged in' });
    const v = db.vouchers[String(m[1]).toUpperCase()], r = v && db.rewards[v.rewardId];
    if (m[2] === 'redeem') {
      // only the artist who offered the tickets can check them in
      if (!v || !r || r.ownerId !== me.id) return send(res, 404, { error: 'Not a ticket for your shows' });
      const fan = db.users[v.userId], listenerName = fan ? fan.name : '', fanAvatar = fan ? avatarUrl(fan) : null; // not `avatarUrl`: that's the helper
      if (v.status === 'redeemed') return send(res, 409, { error: 'Already used', redeemedAt: v.redeemedAt, voucher: voucherJson(v), listenerName, avatarUrl: fanAvatar });
      if (v.status === 'cancelled') return send(res, 409, { error: 'This ticket was given back or taken back', voucher: voucherJson(v), listenerName, avatarUrl: fanAvatar });
      v.status = 'redeemed'; v.redeemedAt = Date.now(); save();
      return send(res, 200, { ok: true, voucher: voucherJson(v), listenerName, avatarUrl: fanAvatar, gifted: !!v.gifted, reward: myRewardJson(r) });
    }
    if (m[2] === 'revoke') {
      if (!v || !r || r.ownerId !== me.id) return send(res, 404, { error: 'Not one of your tickets' });
      if (v.status !== 'issued') return send(res, 409, { error: v.status === 'redeemed' ? 'Already used at the door' : 'Already taken back' });
      v.status = 'cancelled'; r.claimed = Math.max(0, r.claimed - 1);
      if (!v.gifted) ledger(v.userId).push({ id: newId(), at: Date.now(), kind: 'refund', ref: v.code, points: r.cost, note: `Ticket taken back: ${r.title}` });
      save();
      return send(res, 200, { ok: true, reward: myRewardJson(r) });
    }
    if (!v || v.userId !== me.id) return send(res, 404, { error: 'Ticket not found' });
    if (v.status !== 'issued') return send(res, 409, { error: v.status === 'redeemed' ? 'This ticket was already used' : 'Already given back' });
    v.status = 'cancelled'; if (r) r.claimed = Math.max(0, r.claimed - 1);
    if (!v.gifted) ledger(me.id).push({ id: newId(), at: Date.now(), kind: 'refund', ref: v.code, points: r ? r.cost : 0, note: `Gave back: ${r ? r.title : v.code}` });
    save();
    return send(res, 200, { ok: true, voucher: voucherJson(v), balance: balanceOf(me.id) });
  }
  // Local development only: the seed gives the demo fan points from earlier days (blocked in production and from outside)
  if (req.method === 'POST' && p === '/api/dev/points') {
    // SEED_SHOWCASE=1 lets the showcase seed (running inside this container) give fans points from earlier days
    if (!seedAllowed(req)) return send(res, 404, { error: 'Not found' });
    const b = await readJson(req);
    const u = Object.values(db.users).find(x => x.email === String(b.email || '').toLowerCase());
    if (!u || !Number.isInteger(b.points)) return send(res, 400, { error: 'email and points' });
    ledger(u.id).push({ id: newId(), at: Date.now() - 86400000 * (b.daysAgo || 1), kind: 'track', ref: 'seed', points: b.points, note: b.note || 'Earlier reviews' });
    save();
    return send(res, 200, { balance: balanceOf(u.id) });
  }

  // ---------- AI setup assistant (#46): prompt -> proposed settings -> the artist applies them ----------
  if (req.method === 'POST' && p === '/api/assistant/plans') {
    if (!me) return send(res, 401, { error: 'Log in as an artist to use the assistant' });
    if (me.role !== 'artist') return send(res, 403, { error: 'The setup assistant is for artists' });
    const b = await readJson(req);
    const prompt = String(b.prompt || '').trim().slice(0, 1000);
    if (prompt.length < 5) return send(res, 400, { error: 'Tell the assistant what you want to set up' });
    // { refine: planId }: change an earlier draft ("make it 500 listens", "drop the tickets") instead of starting over
    let parent = null;
    if (b.refine) {
      parent = db.plans[b.refine];
      if (!parent || parent.ownerId !== me.id) return send(res, 404, { error: 'Plan not found' });
      if (parent.status !== 'draft') return send(res, 409, { error: `That plan was already ${parent.status}` });
    }
    if (overLimit('plans', req, me) || overLimitAccount('plans', me)) return tooMany(res, 'AI plans');
    const history = parent ? { prompt: parent.prompt, summary: parent.summary, actions: parent.actions } : null;
    const made = await AI.makePlan(prompt, assistantContext(me), undefined, history);
    const plan = { id: newId(), ownerId: me.id, prompt: parent ? parent.prompt : prompt, changes: parent ? [...(parent.changes || []), prompt] : [],
      parentId: parent ? parent.id : null, createdAt: Date.now(), status: 'draft', ...made };
    if (parent) parent.status = 'replaced';
    db.plans[plan.id] = plan; save();
    return send(res, 201, planJson(plan));
  }
  // ---------- HypeMap AI chat pop-up (artists, and visitors who are not logged in; not fans): streamed markdown; setup requests become draft plans ----------
  // Response: newline-delimited JSON events {t:'delta',text} ... {t:'plan',plan} {t:'next',items} {t:'done',source} | {t:'error',error}
  // Stored conversations: { conversationId?, message, page } (no id = a new conversation), or { conversationId, retry: true }
  // to answer the last question again. The old { messages } body still works, without storing anything.
  if (req.method === 'POST' && p === '/api/assistant/chat') {
    if (!me) return send(res, 401, { error: 'Log in as an artist to use HypeMap AI' });
    if (me.role !== 'artist') return send(res, 403, { error: 'HypeMap AI is for artists' });
    const b = await readJson(req);
    const stored = b.conversationId != null || typeof b.message === 'string' || b.retry === true;
    let convo = null, messages;
    if (stored) {
      if (b.conversationId != null && !(convo = Conv.get(db.chats, b.conversationId, me.id))) return send(res, 404, { error: 'Conversation not found' });
      const text = String(b.message || '').trim().slice(0, 2000);
      if (b.retry ? !convo || !Conv.dropLastAnswer(convo) : !text) return send(res, 400, { error: b.retry ? 'Nothing to try again' : 'Write a message' });
      if (overLimit('chat', req, me) || overLimitAccount('chat', me)) return tooMany(res, 'AI messages');
      if (!convo) convo = Conv.create(db.chats, me.id, text, newId());
      if (!b.retry) Conv.append(convo, { role: 'user', content: text });
      save(); // the question is kept even if the answer fails
      messages = Chat.cleanMessages(Conv.historyForModel(convo, db.plans, planLine));
    } else {
      messages = Chat.cleanMessages(b.messages);
      if (!messages) return send(res, 400, { error: 'Send the conversation, ending with your message' });
      if (overLimit('chat', req, me) || overLimitAccount('chat', me)) return tooMany(res, 'AI messages');
    }
    if (!messages) return send(res, 400, { error: 'Write a message' });
    const mode = 'artist';
    const opts = { mode, ctx: assistantContext(me), facts: chatFacts(me), contextText: chatContextText(me, String(b.page || '').slice(0, 200)) };
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    const ev = o => { if (!res.writableEnded) res.write(JSON.stringify(o) + '\n'); };
    if (convo) ev({ t: 'conversation', id: convo.id, title: convo.title });
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    let streamed = '';
    try {
      const out = await Chat.chatTurn(messages, opts, text => { streamed += text; ev({ t: 'delta', text }); }, undefined, ac.signal);
      let plan = null;
      if (out.plan) {
        plan = { id: newId(), ownerId: me.id, prompt: messages[messages.length - 1].content.slice(0, 1000), changes: [], parentId: null,
          createdAt: Date.now(), status: 'draft', source: out.source, model: out.model || null, error: out.error || null, via: 'chat',
          conversationId: convo ? convo.id : null, ...out.plan };
        // one live plan per conversation: a new one replaces the drafts before it, so nothing gets created twice
        const replaced = convo ? Object.values(db.plans).filter(x => x.conversationId === convo.id && x.status === 'draft') : [];
        for (const x of replaced) { x.status = 'replaced'; x.replacedBy = plan.id; }
        db.plans[plan.id] = plan;
        if (replaced.length) ev({ t: 'replaced', ids: replaced.map(x => x.id) });
        ev({ t: 'plan', plan: planJson(plan) });
      }
      if (out.next && out.next.length) ev({ t: 'next', items: out.next });
      if (convo && (out.text || streamed || plan)) Conv.append(convo, { role: 'assistant', content: out.text || streamed, planId: plan && plan.id,
        next: out.next && out.next.length ? out.next : null, source: out.source, stopped: !!out.aborted });
      if (convo || plan) save();
      ev({ t: 'done', mode, source: out.source, model: out.model || null, error: out.error || null });
    } catch (e) {
      console.error('chat failed:', e.message);
      ev({ t: 'error', error: 'Something went wrong. Try again.' });
    }
    return res.end();
  }
  // The artist's conversations: list, open (with each plan as it is now), delete
  if (req.method === 'GET' && p === '/api/assistant/conversations') {
    if (!me || me.role !== 'artist') return send(res, me ? 403 : 401, { error: 'HypeMap AI is for artists' });
    return send(res, 200, Conv.list(db.chats, me.id));
  }
  if ((m = /^\/api\/assistant\/conversations\/([\w-]+)$/.exec(p))) {
    const c = me && Conv.get(db.chats, m[1], me.id);
    if (!c) return send(res, 404, { error: 'Conversation not found' });
    if (req.method === 'DELETE') { Conv.remove(db.chats, c.id, me.id); save(); return send(res, 200, { ok: true }); }
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    return send(res, 200, { id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt,
      messages: c.messages.map(x => ({ role: x.role, content: x.content, at: x.at, next: x.next || null, source: x.source || null, stopped: !!x.stopped,
        plan: x.planId && db.plans[x.planId] ? planJson(db.plans[x.planId]) : null })) });
  }
  if ((m = /^\/api\/assistant\/plans\/([\w-]+)(?:\/(apply|discard))?$/.exec(p))) {
    const plan = db.plans[m[1]];
    if (!me || !plan || plan.ownerId !== me.id) return send(res, 404, { error: 'Plan not found' });
    if (req.method === 'GET' && !m[2]) return send(res, 200, planJson(plan));
    if (req.method !== 'POST' || !m[2]) return send(res, 405, { error: 'Method not allowed' });
    if (plan.status !== 'draft') return send(res, 409, { error: `This plan was already ${plan.status}`, status: plan.status });
    if (m[2] === 'discard') { plan.status = 'discarded'; save(); return send(res, 200, planJson(plan)); }
    const b = await readJson(req);
    // the artist may untick or edit actions on the review page; edits go through the same validation again
    let actions = plan.actions;
    if (Array.isArray(b.actions)) actions = AI.normalizePlan({ actions: b.actions.filter(a => a && a.include !== false) }, assistantContext(me)).actions;
    // all or nothing: if something essential is missing (a title, the songs), nothing is created
    const problems = AI.planProblems(actions);
    if (problems.length) return send(res, 400, { error: problems.join(' '), problems });
    plan.results = applyPlanActions(me, actions);
    plan.actions = actions; plan.status = 'applied'; plan.appliedAt = Date.now();
    save();
    return send(res, 200, planJson(plan));
  }

  if (req.method === 'GET' && p === '/api/health') return send(res, 200, { ok: true, tests: Object.keys(db.tests).length });

  // Artist dashboard data
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/results$/.exec(p))) {
    const test = db.tests[m[1]]; requireStats(test, url, me);
    // Statistics use only the reviews we trust; ?all=1 shows everything. `trust` explains what was left out.
    const all = db.sessions[test.id] || [], ok = trusted(all), showAll = url.searchParams.get('all') === '1';
    const { sessions: shown, lens } = applyLens(test, showAll ? all : ok, url);
    const why = {}; for (const x of all) if (trustOf(x) < TRUST_MIN) for (const f of (x.trust || x.quality || { flags: [] }).flags) why[f] = (why[f] || 0) + 1;
    // the dashboard plays every version (the artist's own audio, signed for this dashboard), with the song sections
    const pt = publicTest(test);
    pt.versions = pt.versions.map((v, i) => { const f = test.versions[i].file;
      return { ...v, sections: test.versions[i].sections || [], audioUrl: !f ? null : test.ownerId ? `/audio/${f}?t=${A.signAudio(AUDIO_SECRET, f, `admin:${test.id}`)}` : `/audio/${f}` }; });
    return send(res, 200, { test: { ...pt, labels: test.versions.map(v => v.label), released: test.released || null, genres: L.testGenres(test, db.users) },
      segments: segmentsOf(test, shown), lens,
      ...aggregate(test, shown),
      trust: { total: all.length, authentic: ok.length, excluded: all.length - ok.length, share: all.length ? Math.round(100 * ok.length / all.length) : 100, why, showingAll: showAll } });
  }

  // Who is listening: archetypes (hitmakers, mavericks…), genre ears, the hit forecast, top voices (lib/listeners.js)
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/audience$/.exec(p))) {
    const test = db.tests[m[1]]; requireStats(test, url, me);
    const all = db.sessions[test.id] || [], ctx = lensCtx(test);
    const report = L.lensReport({ test, sessions: url.searchParams.get('all') === '1' ? all : trusted(all), profiles: ctx.profiles, users: db.users,
      isFollower: ctx.isFollower, reviewsOfArtist: ctx.reviewsOfArtist, genreLabels });
    return send(res, 200, { ...report, labels: test.versions.map(v => v.label), trackGenres: L.testGenres(test, db.users),
      ownGenres: !!(test.genres && test.genres.length), allGenres: G.GENRES });
  }
  // The genres of one preview (else the artist's profile genres are used): { genres: [...] } (up to 3, [] = back to the profile's)
  if (req.method === 'PUT' && (m = /^\/api\/tests\/([\w-]+)\/genres$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url, me);
    const g = G.parseGenres((await readJson(req)).genres, 'artist');
    if (!g.ok) return send(res, 400, { error: g.error });
    if (g.value.length) test.genres = g.value; else delete test.genres;
    save();
    return send(res, 200, { genres: L.testGenres(test, db.users), own: !!test.genres });
  }

  // Producer notes written by Claude (cached until new fans arrive). ?refresh=1 forces a new call.
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/ai$/.exec(p))) {
    const test = db.tests[m[1]]; requireStats(test, url, me);
    const sessions = db.sessions[test.id] || [];
    const cached = aiCache.get(test.id);
    if (cached && cached.sessions === sessions.length && !url.searchParams.get('refresh')) return send(res, 200, cached.result);
    const result = await producerNotes(test, aggregate(test, trusted(sessions)));
    aiCache.set(test.id, { sessions: sessions.length, result });
    return send(res, 200, result);
  }

  // Live stream: dashboard gets an `update` event whenever a fan submits.
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/stream$/.exec(p))) {
    const test = db.tests[m[1]]; requireStats(test, url, me);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    if (!streams.has(test.id)) streams.set(test.id, new Set());
    streams.get(test.id).add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); streams.get(test.id).delete(res); });
    return;
  }

  // Profile photos: the name changes with every upload, so browsers may keep them for a long time
  if (req.method === 'GET' && (m = /^\/avatars\/([\w-]+\.(?:png|jpg|webp))$/.exec(p))) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return serveFile(req, res, path.join(AVATAR_DIR, m[1]));
  }
  if (req.method === 'GET' && (m = /^\/audio\/([\w.-]+)$/.exec(p))) {
    const t = testForFile(m[1]);
    if (t && t.ownerId && !(me && me.id === t.ownerId)) {
      const fanKey = A.verifyAudio(AUDIO_SECRET, m[1], url.searchParams.get('t'));
      if (!fanKey) return send(res, 403, { error: 'This audio link is not valid or has expired' });
      // once expired, only people who had already started can finish
      if (isExpired(t) && fanKey !== `admin:${t.id}` && !(t.listens || []).some(l => l.fanKey === fanKey)) return send(res, 410, { error: 'This preview has expired' });
    }
    return serveFile(req, res, path.join(UPLOAD_DIR, m[1]));
  }

  // Pretty routes -> static pages (HEAD too: some link-preview bots and uptime checks use it)
  if (req.method === 'GET' || req.method === 'HEAD') {
    let rel = p === '/' ? '/index.html' : p;
    if (/^\/t\/[\w-]+$/.test(p)) rel = '/listen.html';
    if (/^\/d\/[\w-]+$/.test(p)) rel = '/dashboard.html';
    if (p === '/live') rel = '/live.html';
    if (p === '/check') rel = '/check.html';
    if (p === '/studio') rel = '/studio.html';
    if (p === '/assistant') rel = '/assistant.html';
    if (/^\/c\/[\w-]+$/.test(p)) rel = '/concert.html';
    if (/^\/cd\/[\w-]+$/.test(p)) rel = '/concert-dashboard.html';
    if (p === '/login' || p === '/signup') rel = '/login.html';
    if (p === '/feed') rel = '/feed.html';
    if (p === '/rewards') rel = '/rewards.html';
    if (/^\/a\/[\w-]+$/.test(p)) rel = '/artist.html';
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
    if (/^\/(t|a)\/[\w-]+$/.test(p) || p === '/') return servePageWithPreview(req, res, file, p);
    return serveFile(req, res, file);
  }
  send(res, 404, { error: 'Not found' });
}

http.createServer((req, res) => {
  handle(req, res).catch(err => {
    if (!err.status) console.error(err);
    if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'Server error' });
  });
}).listen(PORT, () => {
  console.log(`HypeMap running on http://localhost:${PORT}`);
  // SEED_SHOWCASE=1: fill the app with simulated artists and fans once (the script skips if they already exist)
  if (process.env.SEED_SHOWCASE === '1') {
    const child = require('child_process').spawn(process.execPath, [path.join(__dirname, 'scripts', 'seed-showcase.js')],
      { env: { ...process.env, BASE_URL: `http://127.0.0.1:${PORT}` }, stdio: 'inherit' });
    child.on('exit', code => console.log(`Showcase seed finished (exit ${code})`));
  }
});
