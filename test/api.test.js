// End-to-end API tests: starts the real server on a random port with a throwaway data folder.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 4100 + Math.floor(Math.random() * 800);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hypemap-test-'));
let server;

test.before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, PORT: String(PORT), DATA_DIR }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
test.after(() => { server.kill(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

const post = (url, body, headers = {}) => fetch(BASE + url, { method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function newTest() {
  const r = await post('/api/tests', { artist: 'Ana, "The" Artist', title: 'Song, Part 1', versionCount: 2, labels: ['Mix A', 'Mix "B"'] });
  assert.strictEqual(r.status, 201);
  return r.json();
}

test('one session per fan per test (fan id in body)', async () => {
  const t = await newTest();
  const body = { fanId: 'fan-aaaaaaaa', events: [{ v: 0, t: 3, type: 'love' }], reached: { 0: 10, 1: 5 }, favorite: 0 };
  assert.strictEqual((await post(`/api/tests/${t.id}/sessions`, body)).status, 201);
  const dup = await post(`/api/tests/${t.id}/sessions`, body);
  assert.strictEqual(dup.status, 409);
  assert.strictEqual((await dup.json()).duplicate, true);
  // a different fan is fine
  assert.strictEqual((await post(`/api/tests/${t.id}/sessions`, { ...body, fanId: 'fan-bbbbbbbb' })).status, 201);
  // the same fan can still take part in another test
  const t2 = await newTest();
  assert.strictEqual((await post(`/api/tests/${t2.id}/sessions`, body)).status, 201);
});

test('cookie stops a second vote even if localStorage was cleared', async () => {
  const t = await newTest();
  const info = await fetch(`${BASE}/api/tests/${t.id}`);
  const cookie = info.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^hm_fan=/);
  assert.strictEqual((await info.json()).alreadyVoted, false);

  const first = await post(`/api/tests/${t.id}/sessions`, { fanId: 'fan-cccccccc', events: [], reached: {}, favorite: 1 }, { Cookie: cookie });
  assert.strictEqual(first.status, 201);
  const second = await post(`/api/tests/${t.id}/sessions`, { fanId: 'fan-new-id-1', events: [], reached: {}, favorite: 1 },
    { Cookie: first.headers.get('set-cookie').split(';')[0] });
  assert.strictEqual(second.status, 409);
});

test('alreadyVoted is reported to a returning fan', async () => {
  const t = await newTest();
  const r = await post(`/api/tests/${t.id}/sessions`, { fanId: 'fan-dddddddd', events: [], reached: {}, favorite: 0 });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const info = await (await fetch(`${BASE}/api/tests/${t.id}`, { headers: { Cookie: cookie } })).json();
  assert.strictEqual(info.alreadyVoted, true);
});

test('session without any fan id is rejected', async () => {
  const t = await newTest();
  assert.strictEqual((await post(`/api/tests/${t.id}/sessions`, { events: [], reached: {}, favorite: 0 })).status, 400);
});

test('CSV export: needs the admin key and lists taps, reach and votes', async () => {
  const t = await newTest();
  await post(`/api/tests/${t.id}/sessions`, { fanId: 'fan-eeeeeeee', favorite: 1,
    events: [{ v: 0, t: 3.21, type: 'love' }, { v: 1, t: 7, type: 'drop' }], reached: { 0: 12.34, 1: 20 } });

  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}/export.csv?key=wrong`)).status, 404);
  const r = await fetch(`${BASE}/api/tests/${t.id}/export.csv?key=${t.adminKey}`);
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.match(r.headers.get('content-disposition'), /hypemap-song-part-1\.csv/);
  const lines = (await r.text()).replace(/^﻿/, '').trim().split('\r\n');
  assert.strictEqual(lines[0], 'session_id,submitted_at,version_idx,version_label,type,seconds');
  assert.strictEqual(lines.length, 1 + 2 + 2 + 1);
  assert.ok(lines.some(l => l.endsWith(',0,Mix A,love,3.2')));
  assert.ok(lines.some(l => l.endsWith(',1,"Mix ""B""",drop,7')));
  assert.ok(lines.some(l => l.endsWith(',0,Mix A,reached,12.3')));
  assert.ok(lines.some(l => l.endsWith(',1,"Mix ""B""",favorite,')));
});
