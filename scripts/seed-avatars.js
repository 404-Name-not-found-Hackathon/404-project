// Gives the demo accounts a profile photo: illustrated, abstract avatars (scripts/demo-avatars.js), never photos
// of real people. Logs in as each demo account and uploads one only if it has none yet, so it is safe to re-run
// and never replaces a photo someone uploaded by hand. About 1 in 7 fans stays without a photo, like in real life.
// Usage (server running): npm run seed:avatars   (also called by seed-demo and seed-showcase)
const { artistAvatar, fanAvatar } = require('./demo-avatars');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const PASSWORD = 'demo1234';
const ARTISTS = ['artist@demo.hm', 'nora@demo.hm', 'kairo@demo.hm', 'mira@demo.hm', 'lanterns@demo.hm', 'ozon@demo.hm'];
const FANS = ['fan@demo.hm', ...Array.from({ length: 160 }, (_, i) => `fan${String(i + 1).padStart(3, '0')}@demo.hm`)];

async function giveAvatar(email, makeImage) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  if (!r.ok) return 'missing';                         // this demo account doesn't exist here
  const { user } = await r.json();
  if (user.avatarUrl) return 'had';
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const up = await fetch(`${BASE}/api/me/avatar`, { method: 'PUT', headers: { 'Content-Type': 'image/png', Cookie: cookie }, body: makeImage(email) });
  return up.ok ? 'added' : `error ${up.status}`;
}

async function main({ only } = {}) {
  const count = {};
  const tally = s => { count[s] = (count[s] || 0) + 1; };
  for (const email of ARTISTS) if (!only || only.includes(email)) tally(await giveAvatar(email, artistAvatar));
  for (const [i, email] of FANS.entries()) {
    if (only && !only.includes(email)) continue;
    if (i > 0 && i % 7 === 0) { tally('left without'); continue; } // some fans never add a photo
    tally(await giveAvatar(email, fanAvatar));
  }
  console.log(`Avatars  ${Object.entries(count).map(([k, n]) => `${n} ${k}`).join(', ')}`);
}

if (require.main === module) main().catch(e => { console.error('Avatar seed failed. Is the server running?\n', e.message); process.exit(1); });
module.exports = { main };
