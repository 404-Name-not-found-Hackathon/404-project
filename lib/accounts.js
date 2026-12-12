// Accounts helpers: password hashing, session tokens, signed audio urls, login rate limit.
// Spec: docs/accounts-spec.md. No dependencies.
const crypto = require('crypto');

const SCRYPT_KEYLEN = 64;
const SESSION_DAYS = 30;
const AUDIO_TTL_MS = 2 * 60 * 60 * 1000; // signed audio urls are valid ~2 hours

function hashPassword(password, salt = crypto.randomBytes(16).toString('base64url')) {
  return new Promise((resolve, reject) =>
    crypto.scrypt(String(password), salt, SCRYPT_KEYLEN, (err, key) => err ? reject(err) : resolve({ hash: key.toString('base64url'), salt })));
}
async function verifyPassword(password, hash, salt) {
  if (!hash || !salt) return false;
  const { hash: h } = await hashPassword(password, salt);
  const a = Buffer.from(h), b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const newToken = () => crypto.randomBytes(32).toString('base64url');
const sessionExpiry = (now = Date.now()) => now + SESSION_DAYS * 24 * 3600 * 1000;

function sessionCookie(token, secure) {
  return `hm_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 24 * 3600}${secure ? '; Secure' : ''}`;
}
const clearSessionCookie = secure => `hm_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`;

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
function validateRegistration(b) {
  const email = String(b.email || '').trim().toLowerCase();
  const password = String(b.password || '');
  const name = String(b.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const role = b.role;
  if (!EMAIL_RE.test(email)) return { error: 'Enter a valid email address' };
  if (password.length < 8) return { error: 'The password needs at least 8 characters' };
  if (password.length > 200) return { error: 'The password is too long' };
  if (!name) return { error: 'Enter your name' };
  if (!['artist', 'listener'].includes(role)) return { error: 'Choose: I make music or I listen' };
  return { email, password, name, role };
}

// ---------- signed audio urls: t = <expiry>.<fanKey base64url>.<hmac> ----------
function signAudio(secret, file, fanKey, now = Date.now()) {
  const exp = now + AUDIO_TTL_MS;
  const sig = crypto.createHmac('sha256', secret).update(`${file}|${fanKey}|${exp}`).digest('base64url');
  return `${exp}.${Buffer.from(fanKey).toString('base64url')}.${sig}`;
}
// returns the fanKey the url was signed for, or null if the token is missing, forged or expired
function verifyAudio(secret, file, token, now = Date.now()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < now) return null;
  let fanKey;
  try { fanKey = Buffer.from(parts[1], 'base64url').toString('utf8'); } catch { return null; }
  const want = Buffer.from(crypto.createHmac('sha256', secret).update(`${file}|${fanKey}|${exp}`).digest('base64url'));
  const got = Buffer.from(parts[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? fanKey : null;
}

// ---------- login rate limit: max 10 failed attempts per email per 15 minutes ----------
function rateLimiter({ max = 10, windowMs = 15 * 60 * 1000 } = {}) {
  const fails = new Map();
  const recent = (key, now) => (fails.get(key) || []).filter(t => now - t < windowMs);
  return {
    blocked(key, now = Date.now()) { return recent(key, now).length >= max; },
    fail(key, now = Date.now()) { const r = recent(key, now); r.push(now); fails.set(key, r); },
    reset(key) { fails.delete(key); },
  };
}

module.exports = { hashPassword, verifyPassword, newToken, sessionExpiry, sessionCookie, clearSessionCookie,
  validateRegistration, signAudio, verifyAudio, rateLimiter, AUDIO_TTL_MS };
