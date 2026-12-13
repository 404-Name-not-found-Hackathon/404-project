// The fan's photo travels with their ticket: the artist's ticket list and the door check show it.
// (Regression: the server read `u.avatarUrl`, which users don't have; the photo is `avatar` -> avatarUrl().)
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const PORT = 8100 + Math.floor(Math.random() * 800), BASE = `http://127.0.0.1:${PORT}`;
let server;
test.before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, PORT: String(PORT), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'hm-tix-')) }, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {} await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
test.after(() => server && server.kill());
const call = (cookie, url, method = 'GET', body, type = 'application/json') => fetch(BASE + url, { method,
  body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : body,
  headers: { 'Content-Type': type, ...(cookie ? { Cookie: cookie } : {}) } });
let n = 0;
async function signup(role) {
  const email = `t${++n}-${Date.now()}@test.hm`;
  const r = await call(null, '/api/auth/register', 'POST', { email, password: 'demo1234', name: `${role} ${n}`, role });
  return { email, user: (await r.json()).user, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}

test('ticket list and door check show the fan photo', async () => {
  const artist = await signup('artist'), fan = await signup('listener');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  const photo = (await (await call(fan.cookie, '/api/me/avatar', 'PUT', png, 'image/png')).json()).user.avatarUrl;
  assert.match(photo, /^\/avatars\//);

  const c = await (await call(artist.cookie, '/api/concerts', 'POST', { artist: 'A', venue: 'Club', date: 'Sat', setlist: ['One'] })).json();
  const rw = await (await call(artist.cookie, '/api/rewards', 'POST', { title: 'Free ticket', concertId: c.id, cost: 100, stock: 5 })).json();
  assert.ok(rw.id, JSON.stringify(rw));
  assert.strictEqual((await call(null, '/api/dev/points', 'POST', { email: fan.email, points: 150 })).status, 200);
  const claim = await (await call(fan.cookie, `/api/rewards/${rw.id}/claim`, 'POST', {})).json();
  const code = claim.voucher.code;

  const mine = await (await call(artist.cookie, '/api/me/rewards')).json();
  assert.strictEqual(mine[0].vouchers[0].avatarUrl, photo, 'artist ticket list');
  const door = await (await call(artist.cookie, `/api/vouchers/${code}/redeem`, 'POST', {})).json();
  assert.strictEqual(door.ok, true); assert.strictEqual(door.avatarUrl, photo, 'door check');
  const again = await (await call(artist.cookie, `/api/vouchers/${code}/redeem`, 'POST', {})).json();
  assert.strictEqual(again.avatarUrl, photo, 'already used: still shows who it was');
});
