// Static files: gzip, cache validation (ETag/304), HEAD, the friendly 404, security headers, audio ranges.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const PORT = 6100 + Math.floor(Math.random() * 800);
let server;
test.before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, PORT: String(PORT), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'hm-static-')) }, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) return; } catch {} await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
test.after(() => server && server.kill());
// raw request (fetch would unzip by itself and hide the headers we want to check)
const raw = (p, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, res => {
    const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
  });
  req.on('error', reject); req.end();
});

test('text files are gzipped when the browser accepts it, and unzip to the real file', async () => {
  const plain = fs.readFileSync(path.join(__dirname, '..', 'public', 'listen.js'));
  const r = await raw('/listen.js', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.headers['content-encoding'], 'gzip');
  assert.ok(r.body.length < plain.length / 2, 'much smaller');
  assert.ok(zlib.gunzipSync(r.body).equals(plain));
  const noGz = await raw('/listen.js');
  assert.strictEqual(noGz.headers['content-encoding'], undefined); assert.ok(noGz.body.equals(plain));
  const page = await raw('/', { headers: { 'Accept-Encoding': 'gzip' } });   // pages with link previews too
  assert.strictEqual(page.headers['content-encoding'], 'gzip'); assert.match(zlib.gunzipSync(page.body).toString(), /og:image/);
});

test('ETag: a reload gets 304 with no body', async () => {
  const a = await raw('/style.css');
  assert.ok(a.headers.etag);
  const b = await raw('/style.css', { headers: { 'If-None-Match': a.headers.etag } });
  assert.strictEqual(b.status, 304); assert.strictEqual(b.body.length, 0);
});

test('HEAD works for pages and files, without a body', async () => {
  for (const p of ['/', '/listen.js', '/login', '/feed']) {
    const r = await raw(p, { method: 'HEAD' });
    assert.strictEqual(r.status, 200, p); assert.strictEqual(r.body.length, 0, p); assert.ok(r.headers['content-type'], p);
  }
});

test('unknown page: friendly HTML 404 for browsers, plain text otherwise; security headers everywhere', async () => {
  const html = await raw('/no-such-page', { headers: { Accept: 'text/html' } });
  assert.strictEqual(html.status, 404); assert.match(html.body.toString(), /This page dropped off/);
  const api = await raw('/no-such-file.js');
  assert.strictEqual(api.status, 404); assert.doesNotMatch(api.body.toString(), /<html/);
  for (const r of [html, await raw('/'), await raw('/api/health')]) {
    assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(r.headers['x-frame-options'], 'SAMEORIGIN');
    assert.strictEqual(r.headers['referrer-policy'], 'strict-origin-when-cross-origin');
  }
});

test('audio still streams by range (never gzipped)', async () => {
  const t = await (await fetch(`http://127.0.0.1:${PORT}/api/tests`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artist: 'A', title: 'T', versionCount: 2 }) })).json();
  await fetch(`http://127.0.0.1:${PORT}/api/tests/${t.id}/versions/0/audio?key=${t.adminKey}&duration=1`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(5000, 7) });
  const info = await (await fetch(`http://127.0.0.1:${PORT}/api/tests/${t.id}`)).json();
  const r = await raw(info.versions[0].audioUrl, { headers: { Range: 'bytes=100-199', 'Accept-Encoding': 'gzip' } });
  assert.strictEqual(r.status, 206); assert.strictEqual(r.body.length, 100); assert.strictEqual(r.headers['content-encoding'], undefined);
});
