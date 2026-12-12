// Genres and "who to follow": the ranking rules, and the API end to end.
const test = require('node:test');
const assert = require('node:assert');
const { parseGenres, recommend } = require('../lib/genres');

test('parseGenres: known keys only, fixed order, per-role limit', () => {
  assert.deepStrictEqual(parseGenres(['trap', 'pop', 'trap'], 'artist').value, ['pop', 'trap']);
  assert.strictEqual(parseGenres(['pop', 'polka'], 'artist').ok, false);
  assert.strictEqual(parseGenres('pop', 'artist').ok, false);
  assert.strictEqual(parseGenres(['pop', 'rock', 'indie', 'jazz'], 'artist').ok, false);   // artists: 3
  assert.strictEqual(parseGenres(['pop', 'rock', 'indie', 'jazz'], 'listener').ok, true);  // listeners: 5
  assert.deepStrictEqual(parseGenres([], 'listener').value, []);
});

test('recommend: shared genres first (own picks weigh double), then popular; never someone you follow', () => {
  const users = {
    me: { id: 'me', role: 'listener', genres: ['lo-fi'] },
    nora: { id: 'nora', role: 'artist', name: 'Nora', genres: ['synth-pop', 'electronic'] },
    ozon: { id: 'ozon', role: 'artist', name: 'Ozon', genres: ['electronic', 'lo-fi'] },
    lan: { id: 'lan', role: 'artist', name: 'Lanterns', genres: ['indie', 'rock'] },
    kai: { id: 'kai', role: 'artist', name: 'Kairo', genres: ['hip-hop'] },
    big: { id: 'big', role: 'artist', name: 'Big', genres: [] },
  };
  const fol = { nora: 1, ozon: 2, lan: 3, kai: 9, big: 50 };
  const recs = recommend({ users, follows: { me: ['nora'] }, me: users.me, followersOf: id => fol[id] || 0 });
  assert.deepStrictEqual(recs.map(r => r.artist.id), ['ozon', 'big', 'kai', 'lan']);      // ozon matches; rest by followers
  assert.deepStrictEqual(recs[0].because, ['lo-fi', 'electronic']);                       // own pick (2) before followed artist's (1)
  assert.deepStrictEqual(recs[1].because, []);
  // a new listener with no taste yet gets the most followed artists
  const fresh = { id: 'f', role: 'listener' };
  assert.strictEqual(recommend({ users: { ...users, f: fresh }, follows: {}, me: fresh, followersOf: id => fol[id] || 0 })[0].artist.id, 'big');
});

// ---------- API ----------
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const PORT = 7100 + Math.floor(Math.random() * 800), BASE = `http://127.0.0.1:${PORT}`;
let server;
test.before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, PORT: String(PORT), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'hm-genres-')) }, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {} await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
test.after(() => server && server.kill());
const call = (cookie, url, method = 'GET', body) => fetch(BASE + url, { method, body: body === undefined ? undefined : JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } });
let n = 0;
async function signup(role, name) {
  const r = await call(null, '/api/auth/register', 'POST', { email: `g${++n}-${Date.now()}@test.hm`, password: 'demo1234', name, role });
  assert.strictEqual(r.status, 201);
  return { user: (await r.json()).user, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}

test('API: genres on the profile, recommendations for listeners only', async () => {
  const list = await (await call(null, '/api/genres')).json();
  assert.ok(list.genres.some(g => g.key === 'lo-fi')); assert.strictEqual(list.max.artist, 3);
  const nora = await signup('artist', 'Nora G'), ozon = await signup('artist', 'Ozon G'), fan = await signup('listener', 'Fan G');
  assert.strictEqual((await call(nora.cookie, '/api/me', 'PATCH', { genres: ['pop', 'rock', 'indie', 'jazz'] })).status, 400);
  const me = await (await call(nora.cookie, '/api/me', 'PATCH', { genres: ['synth-pop', 'electronic'] })).json();
  assert.deepStrictEqual(me.user.genres, ['synth-pop', 'electronic']);
  await call(ozon.cookie, '/api/me', 'PATCH', { genres: ['lo-fi', 'electronic'] });
  assert.deepStrictEqual((await (await call(null, `/api/artists/${ozon.user.id}`)).json()).artist.genres, ['electronic', 'lo-fi']);

  assert.strictEqual((await call(null, '/api/me/recommendations')).status, 401);
  assert.strictEqual((await call(nora.cookie, '/api/me/recommendations')).status, 403);
  await call(fan.cookie, `/api/artists/${nora.user.id}/follow`, 'POST', {});
  const recs = await (await call(fan.cookie, '/api/me/recommendations')).json();
  assert.ok(!recs.some(r => r.id === nora.user.id), 'never someone you already follow');
  const o = recs.find(r => r.id === ozon.user.id);
  assert.deepStrictEqual(o.because, ['electronic']); assert.strictEqual(recs[0].id, ozon.user.id);
  assert.ok('followers' in o && 'previews' in o && 'avatarUrl' in o);
  // a listener can set favourite genres too
  assert.deepStrictEqual((await (await call(fan.cookie, '/api/me', 'PATCH', { genres: ['lo-fi', 'jazz'] })).json()).user.genres, ['lo-fi', 'jazz']);
});
