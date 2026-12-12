// Listener profiles: what kind of ear each listener has, and which genres they speak for.
// Pure functions over the database (tests, sessions, users, follows), so they are easy to test.
//
// 1. Genre affinity ("who speaks for which genre")
//    Every trusted review adds how much the listener liked the track, squared (0..1: how far they listened,
//    their ratings, 🔥 minus 💤 per minute; squared so loving a track counts far more than sitting through it)
//    to the track's genres (the preview's own genres, else the artist's), split between them.
//    Favourite genres on their profile and the genres of artists they follow add a smaller prior.
//    affinity[g] = A[g] / (ΣA + 1): the more of their listening and liking a genre takes, the more they
//    represent it. The +1 keeps one review from making anyone a full-on "Rock ear".
//
// 2. Track record ("who calls hits")
//    For every preview they reviewed (with at least 3 other trusted reviews), the reference winner is the
//    version the artist released, else the crowd's pick without them (Borda count, leave-one-out, ties broken by
//    first places).
//    Baseline p = how often a typical listener picked that winner. Over all their reviews:
//    z = (hits - Σp) / √Σp(1-p). Beating the typical listener reliably (z ≥ 1.28, ~90% one-sided) = Hitmaker;
//    reliably the opposite (z ≤ -1.28, or their order runs against the crowd's, Kendall τ ≤ -0.1) = Maverick.
//    Fewer than 3 judged reviews = New ear. Everyone else = Balanced.
//    lift = posterior hit rate / baseline (Beta prior worth 2 reviews at the baseline): how much more often
//    than a typical listener they call it. The hit forecast weights each vote by it (0.3 to 2.5).
//
// When a preview is being analysed, its own reviews are left out of everyone's profile (leave-one-out),
// so nobody becomes a "hitmaker" or a "Rock ear" by agreeing with the very result we are weighting.

const MIN_OTHERS = 3;       // other trusted reviews needed to judge a pick
const MIN_JUDGED = 3;       // judged reviews needed for an archetype
const Z = 1.28;             // ~90% one-sided
const PRIOR_FAV = 0.6, PRIOR_FOLLOW = 0.25, KAPPA = 1;
const GENRE_MIN = 0.25;     // affinity at which a listener counts as an "X ear"

const ARCHETYPES = {
  hitmaker: { emoji: '🎯', label: 'Hitmakers', one: 'Hitmaker', text: 'Call the winning version more often than other listeners' },
  maverick: { emoji: '💎', label: 'Mavericks', one: 'Maverick', text: 'Reliably pick against the crowd: niche, early or outside taste' },
  balanced: { emoji: '🎧', label: 'Balanced', one: 'Balanced', text: 'Pick like a typical listener' },
  new: { emoji: '🌱', label: 'New ears', one: 'New ear', text: 'Fewer than 3 judged reviews so far' },
};

const keyOf = s => (s.userId ? `u:${s.userId}` : s.fanId ? `f:${s.fanId}` : null);
const pickOf = s => (Array.isArray(s.ranking) && s.ranking.length ? s.ranking[0] : s.favorite);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r2 = x => Math.round(x * 100) / 100;

function testGenres(t, users) {
  if (Array.isArray(t.genres) && t.genres.length) return t.genres;
  const o = t.ownerId && users[t.ownerId];
  return (o && o.genres) || [];
}

// 0..1: how much a listener enjoyed a track, from what they did (not from which version won)
function liking(test, s) {
  const parts = [];
  const heard = Object.entries(s.reached || {}).map(([v, sec]) => {
    const ver = test.versions[+v]; const dur = (ver && ver.duration) || Math.max(1, sec);
    return { frac: clamp(sec / dur, 0, 1), sec };
  });
  if (heard.length) parts.push([0.4, heard.reduce((a, h) => a + h.frac, 0) / heard.length]);
  const rs = Object.values(s.ratings || {}).flatMap(r => Object.values(r || {})).filter(Number.isInteger);
  if (rs.length) parts.push([0.35, (rs.reduce((a, b) => a + b, 0) / rs.length - 1) / 4]);
  const minutes = Math.max(0.5, heard.reduce((a, h) => a + h.sec, 0) / 60);
  const ev = s.events || [], net = ev.filter(e => e.type === 'love').length - ev.filter(e => e.type === 'drop').length;
  if (heard.length || ev.length) parts.push([0.25, 1 / (1 + Math.exp(-(net / minutes) / 2))]);
  const w = parts.reduce((a, p) => a + p[0], 0);
  return w ? parts.reduce((a, p) => a + p[0] * p[1], 0) / w : 0.5;
}

// Borda points of one review (full ranking, or only the favourite)
function borda(nv, s) {
  const pts = new Array(nv).fill(0);
  if (Array.isArray(s.ranking) && s.ranking.length === nv) s.ranking.forEach((v, place) => { pts[v] = nv - 1 - place; });
  else if (Number.isInteger(s.favorite)) pts[s.favorite] = nv - 1;
  return pts;
}
// Kendall τ between a full ranking and a score per version (higher = better)
function kendall(ranking, score) {
  let c = 0, d = 0;
  for (let i = 0; i < ranking.length; i++) for (let j = i + 1; j < ranking.length; j++) {
    const diff = score[ranking[i]] - score[ranking[j]]; // ranking[i] is placed above ranking[j]
    if (diff > 0) c++; else if (diff < 0) d++;
  }
  return c + d ? (c - d) / (c + d) : 0;
}

// -> Map(listenerKey -> profile). exclude: a test id to leave out.
function buildProfiles({ tests, sessions, users = {}, follows = {}, trustOf = () => 1, trustMin = 0, exclude = null }) {
  const P = new Map();
  const get = key => {
    if (!P.has(key)) P.set(key, { key, userId: key.startsWith('u:') ? key.slice(2) : null, reviews: 0, A: {}, evidence: {},
      judged: 0, hits: 0, expected: 0, variance: 0, earlyHits: 0, tauSum: 0, tauN: 0 });
    return P.get(key);
  };
  for (const t of Object.values(tests)) {
    if (!t || t.id === exclude || !Array.isArray(t.versions)) continue;
    const nv = t.versions.length, genres = testGenres(t, users);
    const list = (sessions[t.id] || []).filter(s => keyOf(s) && trustOf(s) >= trustMin).sort((a, b) => a.at - b.at);
    if (!list.length) continue;
    // genre evidence
    for (const s of list) {
      const p = get(keyOf(s)); p.reviews++;
      if (!genres.length) continue;
      const l = liking(t, s), like = (l * l) / genres.length;
      for (const g of genres) { p.A[g] = (p.A[g] || 0) + like; p.evidence[g] = (p.evidence[g] || 0) + 1; }
    }
    // track record
    if (nv < 2) continue;
    const voters = list.filter(s => Number.isInteger(pickOf(s)));
    if (voters.length < MIN_OTHERS + 1) continue;
    const pts = voters.map(s => borda(nv, s));
    const total = new Array(nv).fill(0); pts.forEach(x => x.forEach((y, v) => { total[v] += y; }));
    const released = t.released && Number.isInteger(t.released.v) ? t.released.v : null;
    const earlyCut = Math.ceil(voters.length * 0.3);
    voters.forEach((s, i) => {
      const others = total.map((y, v) => y - pts[i][v]);
      let ref = released;
      if (ref == null) { // the crowd's pick without this listener: Borda, ties broken by first places, still tied = not judged
        const firsts = new Array(nv).fill(0); voters.forEach((o, j) => { if (j !== i) firsts[pickOf(o)]++; });
        const score = others.map((y, v) => y * 1000 + firsts[v]), best = Math.max(...score);
        const tops = score.map((y, v) => (y === best ? v : -1)).filter(v => v >= 0); if (tops.length > 1) return; ref = tops[0];
      }
      const p0 = voters.filter((o, j) => j !== i && pickOf(o) === ref).length / (voters.length - 1);
      const base = clamp(p0, 0.05, 0.95);
      const pr = get(keyOf(s)), hit = pickOf(s) === ref;
      pr.judged++; pr.expected += base; pr.variance += base * (1 - base);
      if (hit) { pr.hits++; if (i < earlyCut) pr.earlyHits++; }
      if (Array.isArray(s.ranking) && s.ranking.length === nv && nv > 2) { pr.tauSum += kendall(s.ranking, others); pr.tauN++; }
    });
  }
  // stated taste: favourite genres and followed artists' genres
  for (const p of P.values()) {
    const u = p.userId && users[p.userId]; if (!u) continue;
    for (const g of u.genres || []) p.A[g] = (p.A[g] || 0) + PRIOR_FAV;
    for (const a of follows[u.id] || []) for (const g of (users[a] && users[a].genres) || []) p.A[g] = (p.A[g] || 0) + PRIOR_FOLLOW;
  }
  for (const p of P.values()) finish(p);
  return P;
}

function finish(p) {
  const sum = Object.values(p.A).reduce((a, b) => a + b, 0);
  p.affinity = {};
  for (const [g, a] of Object.entries(p.A)) p.affinity[g] = r2(a / (sum + KAPPA));
  p.genres = Object.entries(p.affinity).filter(([, w]) => w >= GENRE_MIN).sort((a, b) => b[1] - a[1]).map(([g]) => g);
  p.z = p.variance > 0 ? r2((p.hits - p.expected) / Math.sqrt(p.variance)) : 0;
  p.tau = p.tauN ? r2(p.tauSum / p.tauN) : null;
  const base = p.judged ? p.expected / p.judged : null;
  p.lift = base ? r2(clamp(((p.hits + 2 * base) / (p.judged + 2)) / base, 0.3, 2.5)) : 1;
  p.archetype = p.judged < MIN_JUDGED ? 'new'
    : p.z >= Z ? 'hitmaker'
    : p.z <= -Z || (p.tau != null && p.tauN >= MIN_JUDGED && p.tau <= -0.1) ? 'maverick' : 'balanced';
  if (p.archetype === 'new') p.lift = 1;
  p.early = p.archetype === 'hitmaker' && p.earlyHits * 2 >= p.hits;
  p.record = { hits: p.hits, judged: p.judged, typical: p.judged ? r2(p.expected) : null };
  delete p.A;
  return p;
}

// Weighted vote: share of each version among the favourites, each review counting `w(s)`
function weightedVote(nv, sessions, w) {
  const tot = new Array(nv).fill(0); let sum = 0, sq = 0;
  for (const s of sessions) { const v = pickOf(s), x = w(s); if (!Number.isInteger(v) || !(x > 0)) continue; tot[v] += x; sum += x; sq += x * x; }
  const shares = tot.map(x => (sum ? r2(x / sum) : 0));
  const best = sum ? shares.indexOf(Math.max(...shares)) : null;
  const sorted = shares.slice().sort((a, b) => b - a);
  return { shares, winner: best, margin: sum && nv > 1 ? r2(sorted[0] - sorted[1]) : null, weight: r2(sum), nEff: sq ? r2(sum * sum / sq) : 0 };
}

// What the dashboard needs for one preview. sessions: the reviews being shown (already trust-filtered).
// isFollower(s) -> bool; reviewsOfArtist(key) -> how many of this artist's previews the listener reviewed (trusted).
function lensReport({ test, sessions, profiles, users = {}, isFollower = () => false, reviewsOfArtist = () => 0, genreLabels = {} }) {
  const nv = test.versions.length;
  const rows = sessions.map(s => {
    const key = keyOf(s), p = (key && profiles.get(key)) || finish({ key, userId: s.userId || null, reviews: 0, A: {}, evidence: {}, judged: 0, hits: 0, expected: 0, variance: 0, earlyHits: 0, tauSum: 0, tauN: 0 });
    const superfan = isFollower(s) && reviewsOfArtist(key) >= 1; // follows them and reviewed another of their previews
    return { s, p, superfan };
  });
  const mix = Object.fromEntries(Object.keys(ARCHETYPES).map(k => [k, rows.filter(r => r.p.archetype === k).length]));
  const crowd = weightedVote(nv, sessions, () => 1);
  const liftOf = new Map(rows.map(r => [r.s, r.p.lift]));
  const forecast = weightedVote(nv, sessions, s => liftOf.get(s));
  const hitRows = rows.filter(r => r.p.archetype === 'hitmaker');
  const hitmakers = weightedVote(nv, hitRows.map(r => r.s), () => 1);
  // genres: the preview's own, plus any genre at least 3 listeners here speak for
  const own = testGenres(test, users), count = {};
  for (const r of rows) for (const g of r.p.genres) count[g] = (count[g] || 0) + 1;
  const keys = [...new Set([...own, ...Object.keys(count).filter(g => count[g] >= 3).sort((a, b) => count[b] - count[a])])].slice(0, 6);
  const genres = keys.map(g => {
    const byW = new Map(rows.map(r => [r.s, r.p.affinity[g] || 0]));
    return { key: g, label: genreLabels[g] || g, own: own.includes(g), n: rows.filter(r => (r.p.affinity[g] || 0) >= GENRE_MIN).length,
      ...weightedVote(nv, sessions, s => byW.get(s)) };
  });
  const lenses = [
    ...['hitmaker', 'maverick', 'balanced', 'new'].map(k => ({ key: k, ...ARCHETYPES[k], n: mix[k] })),
    { key: 'superfan', emoji: '💛', label: 'Superfans', text: 'Follow you and reviewed another of your previews', n: rows.filter(r => r.superfan).length },
    ...genres.map(g => ({ key: `genre:${g.key}`, emoji: '🎼', label: `${g.label} ears`, text: `Listeners for whom ${g.label} is a big part of their taste`, n: g.n })),
  ];
  const voices = rows.filter(r => r.p.judged >= MIN_JUDGED && Number.isInteger(pickOf(r.s)))
    .sort((a, b) => b.p.lift - a.p.lift || b.p.judged - a.p.judged).slice(0, 6)
    .map(r => { const u = r.s.userId && users[r.s.userId];
      return { name: u && u.role === 'listener' ? u.name : null, userId: u ? u.id : null, archetype: r.p.archetype, early: r.p.early,
        record: r.p.record, lift: r.p.lift, genres: r.p.genres.slice(0, 2).map(g => genreLabels[g] || g), pick: pickOf(r.s), superfan: r.superfan }; });
  return { total: sessions.length, mix, archetypes: ARCHETYPES, lenses, crowd, forecast, hitmakers: { n: hitRows.length, ...hitmakers }, genres, voices,
    judges: rows.filter(r => r.p.judged >= MIN_JUDGED).length };
}

// Keep only the reviews in one lens: 'hitmaker' | 'maverick' | 'balanced' | 'new' | 'superfan' | 'genre:<key>'
function lensFilter(sessions, profiles, who, { isFollower = () => false, reviewsOfArtist = () => 0 } = {}) {
  const prof = s => profiles.get(keyOf(s));
  if (who === 'superfan') return sessions.filter(s => isFollower(s) && reviewsOfArtist(keyOf(s)) >= 1);
  if (who.startsWith('genre:')) { const g = who.slice(6); return sessions.filter(s => { const p = prof(s); return p && (p.affinity[g] || 0) >= GENRE_MIN; }); }
  if (ARCHETYPES[who]) return sessions.filter(s => { const p = prof(s); return (p ? p.archetype : 'new') === who; });
  return null;
}
const validLens = (who, genreKeys) => !!who && (ARCHETYPES[who] || who === 'superfan' || (who.startsWith('genre:') && genreKeys.includes(who.slice(6))));

module.exports = { buildProfiles, lensReport, lensFilter, validLens, weightedVote, liking, kendall, testGenres, keyOf, ARCHETYPES, GENRE_MIN, MIN_JUDGED };
