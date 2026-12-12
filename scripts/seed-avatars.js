// Fills in the demo accounts' profiles: an illustrated, abstract avatar (scripts/demo-avatars.js, never photos of
// real people) and, for artists, their genres (which drive "Artists you might like" in fans' feeds).
// Logs in as each demo account and only fills what is missing, so it is safe to re-run and never replaces
// anything someone changed by hand. About 1 in 7 fans stays without a photo, like in real life.
// Usage (server running): npm run seed:avatars   (also called by seed-demo and seed-showcase)
const { artistAvatar, fanAvatar } = require('./demo-avatars');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const PASSWORD = 'demo1234';
const ARTISTS = ['artist@demo.hm', 'nora@demo.hm', 'kairo@demo.hm', 'mira@demo.hm', 'lanterns@demo.hm', 'ozon@demo.hm'];
const GENRES = { 'artist@demo.hm': ['indie', 'lo-fi'], 'nora@demo.hm': ['pop', 'synth-pop', 'electronic'],
  'kairo@demo.hm': ['hip-hop', 'trap'], 'mira@demo.hm': ['pop', 'rnb', 'soul'], 'lanterns@demo.hm': ['rock', 'indie', 'alternative'],
  'ozon@demo.hm': ['electronic', 'house', 'lo-fi'] };
const FANS = ['fan@demo.hm', ...Array.from({ length: 160 }, (_, i) => `fan${String(i + 1).padStart(3, '0')}@demo.hm`)];

async function fill(email, makeImage, { photo = true } = {}) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  if (!r.ok) return ['missing'];                        // this demo account doesn't exist here
  const { user } = await r.json();
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0], done = [];
  if (GENRES[email] && !(user.genres || []).length) {
    const g = await fetch(`${BASE}/api/me`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ genres: GENRES[email] }) });
    done.push(g.ok ? 'genres set' : `genres error ${g.status}`);
  }
  if (!photo) done.push('left without');
  else if (user.avatarUrl) done.push('had');
  else {
    const up = await fetch(`${BASE}/api/me/avatar`, { method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: makeImage(email) });
    done.push(up.ok ? 'added' : `error ${up.status}`);
  }
  return done;
}

async function main({ only } = {}) {
  const count = {};
  const tally = list => list.forEach(x => { count[x] = (count[x] || 0) + 1; });
  for (const email of ARTISTS) if (!only || only.includes(email)) tally(await fill(email, artistAvatar));
  for (const [i, email] of FANS.entries()) {
    if (only && !only.includes(email)) continue;
    if (i > 0 && i % 7 === 0) { count['left without'] = (count['left without'] || 0) + 1; continue; } // some fans never add a photo
    tally(await fill(email, fanAvatar));
  }
  console.log(`Profiles ${Object.entries(count).map(([k, n]) => `${n} ${k}`).join(', ')}`);
}

if (require.main === module) main().catch(e => { console.error('Avatar seed failed. Is the server running?\n', e.message); process.exit(1); });
module.exports = { main };
