// Odd input must give a clear 4xx, never a 500, and a fan who made a quick test can open its dashboard
// (other fan accounts still can't, even with the key: see the statistics tests in api.test.js).
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const PORT = 9000 + Math.floor(Math.random() * 800), BASE = `http://127.0.0.1:${PORT}`;
let server;
test.before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, PORT: String(PORT), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'hm-hard-')) }, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {} await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
test.after(() => server && server.kill());
const call = (cookie, url, method = 'GET', raw) => fetch(BASE + url, { method, body: raw,
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } });
let n = 0;
async function signup(role) {
  const r = await call(null, '/api/auth/register', 'POST',
    JSON.stringify({ email: `h${++n}-${Date.now()}@test.hm`, password: 'demo1234', name: `${role} ${n}`, role }));
  return { user: (await r.json()).user, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}

test('a JSON body that is not an object is a 400, not a 500', async () => {
  const artist = await signup('artist');
  for (const raw of ['null', '[]', '"x"', '5', 'true']) {
    for (const [cookie, method, url] of [[null, 'POST', '/api/auth/login'], [null, 'POST', '/api/tests'],
      [artist.cookie, 'PATCH', '/api/me'], [artist.cookie, 'POST', '/api/rewards'], [artist.cookie, 'POST', '/api/assistant/chat']]) {
      const r = await call(cookie, url, method, raw);
      assert.strictEqual(r.status, 400, `${method} ${url} with ${raw}`);
    }
  }
});

test('a malformed cookie on the domain does not break the site', async () => {
  for (const cookie of ['x=%', 'hm_session=%E0%A4%A', 'hm_fan=%zz; other=1']) {
    assert.strictEqual((await call(cookie, '/api/me')).status, 200, `api with ${cookie}`);
    assert.strictEqual((await call(cookie, '/')).status, 200, `page with ${cookie}`);
  }
});

test('a fan who made a quick test (no artist account) can open its dashboard with the key', async () => {
  const fan = await signup('listener');
  const t = await (await call(fan.cookie, '/api/tests', 'POST',
    JSON.stringify({ artist: 'Fan Band', title: 'Try', versionCount: 2 }))).json();
  assert.ok(t.adminKey, JSON.stringify(t));
  assert.strictEqual((await call(fan.cookie, `/api/tests/${t.id}/results?key=${t.adminKey}`)).status, 200, 'with the key');
  assert.strictEqual((await call(fan.cookie, `/api/tests/${t.id}/results?key=wrong`)).status, 404, 'wrong key');
  assert.strictEqual((await call(null, `/api/tests/${t.id}/results?key=${t.adminKey}`)).status, 200, 'logged out');
  const other = await signup('listener');
  assert.strictEqual((await call(other.cookie, `/api/tests/${t.id}/results?key=${t.adminKey}`)).status, 403, 'another fan holding the key');
});

test('deleting a preview: its artist, logged in; a key link alone only deletes a quick test without an account', async () => {
  const artist = await signup('artist'), other = await signup('artist');
  const t = await (await call(artist.cookie, '/api/tests', 'POST', JSON.stringify({ title: 'Gone', versionCount: 2 }))).json();
  assert.strictEqual((await call(null, `/api/tests/${t.id}?key=${t.adminKey}`, 'DELETE')).status, 401, 'a passed-around key link');
  assert.strictEqual((await call(other.cookie, `/api/tests/${t.id}?key=${t.adminKey}`, 'DELETE')).status, 403, 'another artist with the key');
  assert.strictEqual((await call(artist.cookie, `/api/tests/${t.id}`, 'DELETE')).status, 200, 'the artist, from the studio');
  assert.strictEqual((await call(artist.cookie, `/api/tests/${t.id}`)).status, 404);
  const quick = await (await call(null, '/api/tests', 'POST', JSON.stringify({ artist: 'Guest', title: 'Quick', versionCount: 2 }))).json();
  assert.strictEqual((await call(null, `/api/tests/${quick.id}?key=${quick.adminKey}`, 'DELETE')).status, 200);
});
