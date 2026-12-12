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

test('ratings and notes are stored, stats and reveal work', async () => {
  const t = await newTest();
  const r = await post(`/api/tests/${t.id}/sessions`, { fanId: 'fan-ratings1', favorite: 1, events: [], reached: { 0: 10, 1: 10 },
    ratings: { 0: { hook: 2, vocals: 3, production: 9, vibe: 'x' }, 1: { hook: 5, vocals: 4, production: 4, vibe: 5 } },
    notes: [{ v: 1, t: 4.26, tag: 'hook', text: 'this hook is fire' }, { v: 7, t: 1, text: 'bad version' }, { v: 0, t: 2 }] });
  assert.strictEqual(r.status, 201);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const s = await (await fetch(`${BASE}/api/tests/${t.id}/stats?key=${t.adminKey}`)).json();
  assert.strictEqual(s.ratingsCount, 6);            // production 9 and vibe 'x' rejected
  assert.strictEqual(s.notes.length, 1);            // invalid version + empty note dropped
  assert.strictEqual(s.notes[0].sentiment, 'positive');
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}/stats?key=nope`)).status, 404);
  // reveal only after voting
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}/reveal?fan=someone-else`)).status, 403);
  const rv = await (await fetch(`${BASE}/api/tests/${t.id}/reveal`, { headers: { Cookie: cookie } })).json();
  assert.strictEqual(rv.myPick, 1); assert.strictEqual(rv.versions[1].label, 'Mix "B"'); assert.ok(rv.badge.name);
});

test('delete a test needs the key', async () => {
  const t = await newTest();
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}?key=bad`, { method: 'DELETE' })).status, 404);
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}?key=${t.adminKey}`, { method: 'DELETE' })).status, 200);
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}`)).status, 404);
});

test('concert: create, code check, one review per fan, results', async () => {
  const cr = await post('/api/concerts', { artist: 'Band', venue: 'Club', setlist: 'One\nTwo\n\nThree' });
  assert.strictEqual(cr.status, 201);
  const c = await cr.json();
  const info = await (await fetch(`${BASE}/api/concerts/${c.id}`)).json();
  assert.deepStrictEqual(info.setlist, ['One', 'Two', 'Three']);
  assert.strictEqual(info.code, undefined, 'the code is never sent to fans');
  const body = { fanId: 'gig-fan-0001', songs: { 0: { score: 5, tags: ['sing-along', 'nope'] }, 2: { score: 2 } }, criteria: { sound: 3, energy: 5 }, comment: 'loved it' };
  assert.strictEqual((await post(`/api/concerts/${c.id}/reviews`, { ...body, code: '0000' === c.code ? '1111' : '0000' })).status, 403);
  assert.strictEqual((await post(`/api/concerts/${c.id}/reviews`, { ...body, code: c.code })).status, 201);
  assert.strictEqual((await post(`/api/concerts/${c.id}/reviews`, { ...body, code: c.code })).status, 409);
  assert.strictEqual((await fetch(`${BASE}/api/concerts/${c.id}/results?key=bad`)).status, 404);
  const res = await (await fetch(`${BASE}/api/concerts/${c.id}/results?key=${c.adminKey}`)).json();
  assert.strictEqual(res.reviews, 1); assert.strictEqual(res.ranked[0], 0);
  assert.deepStrictEqual(res.songs[0].tags.map(x => x.tag), ['sing-along']);
  assert.strictEqual(res.comments[0].sentiment, 'positive');
});

test('QR route returns an SVG made on our server', async () => {
  const r = await fetch(`${BASE}/qr.svg?data=${encodeURIComponent(BASE + '/t/abc')}`);
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /image\/svg\+xml/);
  assert.match(await r.text(), /^<svg/);
  assert.strictEqual((await fetch(`${BASE}/qr.svg`)).status, 400);
});
