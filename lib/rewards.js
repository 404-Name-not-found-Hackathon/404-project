// Rewards: points for real reviews, scaled by a quality score, and voucher codes for free tickets.
// Spec: docs/rewards-spec.md. Pure functions (no db access), so they are easy to test.
//
// Why a quality score: rewards make people answer, but they also tempt people to click through for points.
// We never reward an opinion (a high rating gets the same points as a low one), we reward a serious answer:
// listening for real, not giving the same rating to everything, not contradicting yourself, not spamming taps.
const crypto = require('crypto');
const { sentiment } = require('./stats');

const DAILY_CAP = 60;
const VOUCHER_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const PENALTY = 0.25;          // each quality flag takes 25% off
const MIN_QUALITY = 0.1;
const CRITERIA = ['hook', 'vocals', 'production', 'vibe'];

const clamp01 = x => Math.max(0, Math.min(1, x));
const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

function voucherCode(taken = () => false) {
  for (;;) {
    let c = '';
    for (let i = 0; i < 8; i++) c += VOUCHER_ALPHABET[crypto.randomInt(VOUCHER_ALPHABET.length)];
    if (!taken(c)) return c;
  }
}

const FLAG_TEXT = {
  'same-rating-everywhere': 'the same rating for everything',
  'ranking-contradicts-ratings': 'your #1 got lower ratings than your last place',
  'comment-contradicts-rating': 'a comment that says the opposite of your rating',
  'tap-spam': 'tapping non-stop',
  'few-songs': 'only a few songs rated',
};

// ---------- track test ----------
// Quality from 0 to 1: how much of the tracks was heard, minus 25% for every red flag.
function trackQuality(test, s) {
  const nv = test.versions.length, flags = [];
  const share = test.versions.map((v, i) => {
    const r = Number((s.reached || {})[i]) || 0;
    return v.duration ? clamp01(r / v.duration) : (r > 0 ? 1 : 0);
  });
  const listened = avg(share) || 0;

  const allRatings = Object.values(s.ratings || {}).flatMap(r => CRITERIA.map(c => r[c]).filter(Number.isInteger));
  if (allRatings.length >= 8 && new Set(allRatings).size === 1) flags.push('same-rating-everywhere');

  const avgFor = v => avg(CRITERIA.map(c => (s.ratings || {})[v] && s.ratings[v][c]).filter(Number.isInteger));
  if (Array.isArray(s.ranking) && s.ranking.length === nv && nv >= 2) {
    const first = avgFor(s.ranking[0]), last = avgFor(s.ranking[nv - 1]);
    if (isFinite(first) && isFinite(last) && last - first >= 1.5) flags.push('ranking-contradicts-ratings');
  }
  for (const n of s.notes || []) {
    const a = avgFor(n.v), mood = sentiment(n.text, n.tag);
    if (isFinite(a) && ((mood === 'negative' && a >= 4.5) || (mood === 'positive' && a <= 1.5))) { flags.push('comment-contradicts-rating'); break; }
  }
  const heardMinutes = Object.values(s.reached || {}).reduce((x, y) => x + (Number(y) || 0), 0) / 60;
  const taps = (s.events || []).length;
  if (taps >= 20 && heardMinutes > 0 && taps / heardMinutes > 40) flags.push('tap-spam');

  const quality = Math.max(MIN_QUALITY, clamp01(0.4 + 0.6 * listened) - PENALTY * flags.length);
  return { quality: Math.round(quality * 100) / 100, listened: Math.round(listened * 100) / 100, flags };
}

// Points for a saved track-test session. ctx: { isOwn, earnedToday }
function trackPoints(test, s, ctx = {}) {
  const q = trackQuality(test, s);
  const out = (earned, reason) => ({ earned, reason, quality: q.quality, flags: q.flags });
  if (ctx.isOwn) return out(0, 'No points for your own track');
  const voted = (Array.isArray(s.ranking) && s.ranking.length) || s.favorite != null;
  if (!voted) return out(0, 'Vote to earn points');
  const total = test.versions.reduce((a, v) => a + (v.duration || 0), 0);
  const heard = test.versions.reduce((a, v, i) => a + Math.min(Number((s.reached || {})[i]) || 0, v.duration || Infinity), 0);
  if (total > 0 && heard < 0.4 * total) return out(0, 'Too quick: listen to more of the tracks to earn points');
  const halfEach = test.versions.every((v, i) => !v.duration || (Number((s.reached || {})[i]) || 0) >= 0.5 * v.duration);
  if (!halfEach) return out(0, 'Listen to at least half of every version to earn points');
  let raw = 10;
  const asksRatings = !Array.isArray(test.criteria) || test.criteria.length > 0;
  if (!asksRatings || test.versions.every((_, i) => (s.ratings || {})[i] && Object.keys(s.ratings[i]).length)) raw += 5;
  if ((s.notes || []).length) raw += 5;
  return capped(raw, q, ctx.earnedToday || 0, out);
}

// ---------- concert review ----------
function concertQuality(concert, rv) {
  const flags = [], scores = Object.values(rv.songs || {}).map(x => x.score).filter(Number.isInteger);
  const crit = Object.values(rv.criteria || {}).filter(Number.isInteger);
  const all = [...scores, ...crit];
  if (all.length >= 6 && new Set(all).size === 1) flags.push('same-rating-everywhere');
  const mood = rv.comment ? sentiment(rv.comment) : 'neutral', a = avg(all);
  if (isFinite(a) && ((mood === 'negative' && a >= 4.5) || (mood === 'positive' && a <= 1.5))) flags.push('comment-contradicts-rating');
  const coverage = concert.setlist.length ? clamp01(scores.length / concert.setlist.length) : 1;
  if (concert.setlist.length >= 4 && coverage < 0.34) flags.push('few-songs');
  const quality = Math.max(MIN_QUALITY, clamp01(0.5 + 0.5 * coverage) - PENALTY * flags.length);
  return { quality: Math.round(quality * 100) / 100, coverage: Math.round(coverage * 100) / 100, flags };
}
function concertPoints(concert, rv, ctx = {}) {
  const q = concertQuality(concert, rv);
  const out = (earned, reason) => ({ earned, reason, quality: q.quality, flags: q.flags });
  if (ctx.isOwn) return out(0, 'No points for your own show');
  let raw = 15;
  if (String(rv.comment || '').trim().length >= 20) raw += 5;
  return capped(raw, q, ctx.earnedToday || 0, out);
}

// quality scaling + daily cap, with a reason the fan can read
function capped(raw, q, earnedToday, out) {
  const scaled = Math.round(raw * q.quality);
  const room = Math.max(0, DAILY_CAP - earnedToday);
  const earned = Math.min(scaled, room);
  const why = [];
  if (scaled < raw) why.push(`quality ${Math.round(q.quality * 100)}%${q.flags.length ? `: ${q.flags.map(f => FLAG_TEXT[f]).join(', ')}` : ''}`);
  if (earned < scaled) why.push(room === 0 ? 'daily limit reached' : `daily limit (${DAILY_CAP} points)`);
  return out(earned, earned === 0 && room === 0 ? `Daily limit reached (${DAILY_CAP} points a day). Your review still counts.` : why.length ? `${earned} of ${raw}: ${why.join('; ')}` : 'Full points');
}

module.exports = { DAILY_CAP, VOUCHER_ALPHABET, voucherCode, utcDay, trackQuality, trackPoints, concertQuality, concertPoints, FLAG_TEXT };
