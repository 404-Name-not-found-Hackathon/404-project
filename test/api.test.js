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
// Fake DeepSeek API for the assistant tests: answers with whatever plan the test put in `mockPlan`
const http = require('node:http');
const MOCK_PORT = PORT + 1000;
let mockPlan = { summary: 'ok', actions: [] }, mockFail = false, mockCalls = 0, mockLast = null, mockChat = 'Hello';
const mock = http.createServer((req, res) => {
  let body = ''; req.on('data', c => { body += c; });
  req.on('end', () => {
    mockCalls++; try { mockLast = JSON.parse(body); } catch {}
    if (mockFail) { res.writeHead(500); return res.end('down'); }
    if (mockLast && mockLast.stream) { // chat: server-sent events, a few characters at a time
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (let i = 0; i < mockChat.length; i += 7) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: mockChat.slice(i, i + 7) } }] })}\n\n`);
      return res.end('data: [DONE]\n\n');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(mockPlan) }, finish_reason: 'stop' }] }));
  });
}).listen(MOCK_PORT, '127.0.0.1');
test.after(() => mock.close());

test.before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, PORT: String(PORT), DATA_DIR, MAX_TEST_MB: '1', DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: `http://127.0.0.1:${MOCK_PORT}` }, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
test.after(() => { server.kill(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

const post = (url, body, headers = {}) => fetch(BASE + url, { method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function newTest(extra = {}) {
  const r = await post('/api/tests', { artist: 'Ana, "The" Artist', title: 'Song, Part 1', versionCount: 2, labels: ['Mix A', 'Mix "B"'], ...extra });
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
  const t = await newTest({ criteria: ['hook', 'vocals', 'production', 'vibe'] });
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
  assert.strictEqual(rv.myPick, 1); assert.strictEqual(rv.versions[1].label, 'Mix "B"'); assert.ok(!('total' in rv) && !('agree' in rv));
});

// ---------- what fans rate is up to the artist ----------
test('rating criteria: default hook + vibe, artist can pick, [] means no ratings, others are ignored', async () => {
  const def = await newTest();
  assert.deepStrictEqual((await (await fetch(`${BASE}/api/tests/${def.id}`)).json()).criteria, ['hook', 'vibe']);
  assert.strictEqual((await post('/api/tests', { artist: 'A', title: 'T', criteria: ['hook', 'lyrics'] })).status, 400);

  // an instrumental: no vocals; ratings for criteria that weren't asked are dropped
  const inst = await newTest({ criteria: ['vibe', 'production', 'hook'] });
  assert.deepStrictEqual((await (await fetch(`${BASE}/api/tests/${inst.id}`)).json()).criteria, ['hook', 'production', 'vibe']);
  await post(`/api/tests/${inst.id}/sessions`, { fanId: 'fan-criteria-1', favorite: 0, reached: { 0: 5, 1: 5 },
    ratings: { 0: { hook: 4, vocals: 5, production: 3, vibe: 4 }, 1: { hook: 2, vocals: 1 } } });
  const st = await (await fetch(`${BASE}/api/tests/${inst.id}/stats?key=${inst.adminKey}`)).json();
  assert.strictEqual(st.ratingsCount, 4);                                   // vocals never counted
  assert.deepStrictEqual(st.criteria.map(c => c.key), ['hook', 'production', 'vibe']);

  // the owner can change it later, e.g. to no ratings at all
  const artist = await signup('artist');
  const own = await preview(artist);
  let r = await as(artist.cookie, `/api/tests/${own.id}`, 'PATCH', { criteria: [] });
  assert.deepStrictEqual((await r.json()).criteria, []);
  assert.strictEqual((await as(artist.cookie, `/api/tests/${own.id}`, 'PATCH', { criteria: 'hook' })).status, 400);
  assert.deepStrictEqual((await (await fetch(`${BASE}/api/tests/${own.id}`)).json()).criteria, []);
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

// ---------- accounts (docs/accounts-spec.md) ----------
const cookieOf = r => (r.headers.get('set-cookie') || '').split(';')[0];
const as = (cookie, url, method = 'GET', body) => fetch(BASE + url, { method, body: body === undefined ? undefined : JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', Cookie: cookie } });
let uniq = 0;
async function signup(role, name = `${role} ${++uniq}`) {
  const email = `${role}${uniq}-${Date.now()}@test.hm`;
  const r = await post('/api/auth/register', { email, password: 'demo1234', name, role });
  assert.strictEqual(r.status, 201);
  const { user } = await r.json();
  return { user, email, cookie: cookieOf(r) };
}
async function preview(artist, extra = {}) {
  const r = await as(artist.cookie, '/api/tests', 'POST', { title: 'Song', versionCount: 2, ...extra });
  assert.strictEqual(r.status, 201);
  const t = await r.json();
  for (let v = 0; v < 2; v++)
    await fetch(`${BASE}/api/tests/${t.id}/versions/${v}/audio?key=${t.adminKey}&duration=1`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(64) });
  return t;
}

test('register, me, logout, login, wrong password, duplicate email', async () => {
  const a = await signup('listener', 'Ana');
  assert.match(a.cookie, /^hm_session=/);
  const me = await (await as(a.cookie, '/api/me')).json();
  assert.strictEqual(me.user.name, 'Ana'); assert.strictEqual(me.user.email, a.email);
  assert.strictEqual(me.user.passwordHash, undefined);
  assert.strictEqual((await post('/api/auth/register', { email: a.email.toUpperCase(), password: 'demo1234', name: 'X', role: 'listener' })).status, 409);
  await as(a.cookie, '/api/auth/logout', 'POST', {});
  const out = await as(a.cookie, '/api/me');
  assert.strictEqual(out.status, 200, 'logged out is not an error');
  assert.deepStrictEqual(await out.json(), { user: null });
  assert.strictEqual((await as(a.cookie, '/api/me', 'PATCH', { bio: 'x' })).status, 401);
  assert.strictEqual((await post('/api/auth/login', { email: a.email, password: 'wrongpass' })).status, 401);
  const ok = await post('/api/auth/login', { email: a.email, password: 'demo1234' });
  assert.strictEqual(ok.status, 200);
  const upd = await (await as(cookieOf(ok), '/api/me', 'PATCH', { bio: 'hi <b>' })).json();
  assert.strictEqual(upd.user.bio, 'hi <b>');
});

test('login rate limit: 429 after 10 failed attempts', async () => {
  const a = await signup('listener');
  for (let i = 0; i < 10; i++) assert.strictEqual((await post('/api/auth/login', { email: a.email, password: 'nope-nope' })).status, 401);
  assert.strictEqual((await post('/api/auth/login', { email: a.email, password: 'demo1234' })).status, 429);
});

test('follow, artist profile, search, feed', async () => {
  const art = await signup('artist', 'Zorila Beats'), fan = await signup('listener');
  const t = await preview(art, { maxListens: 5 });
  assert.strictEqual((await as(art.cookie, `/api/artists/${art.user.id}/follow`, 'POST', {})).status, 403, 'artists cannot follow');
  const f = await (await as(fan.cookie, `/api/artists/${art.user.id}/follow`, 'POST', {})).json();
  assert.deepStrictEqual(f, { following: true, followers: 1 });
  const prof = await (await as(fan.cookie, `/api/artists/${art.user.id}`)).json();
  assert.strictEqual(prof.following, true); assert.strictEqual(prof.previews[0].id, t.id); assert.strictEqual(prof.artist.email, undefined);
  const found = await (await fetch(`${BASE}/api/artists?q=zorila`)).json();
  assert.strictEqual(found.length, 1); assert.strictEqual(found[0].followers, 1);
  const feed = await (await as(fan.cookie, '/api/feed')).json();
  assert.strictEqual(feed.length, 1);
  assert.strictEqual(feed[0].listensLeft, 5); assert.strictEqual(feed[0].heard, false); assert.strictEqual(feed[0].artistName, 'Zorila Beats');
  await as(fan.cookie, `/api/tests/${t.id}/start`, 'POST', {});
  assert.strictEqual((await (await as(fan.cookie, '/api/feed')).json())[0].heard, true);
  const un = await (await as(fan.cookie, `/api/artists/${art.user.id}/follow`, 'DELETE')).json();
  assert.deepStrictEqual(un, { following: false, followers: 0 });
  assert.strictEqual((await (await as(fan.cookie, '/api/feed')).json()).length, 0);
});

test('listeners: followers by name, others only counted, owner only', async () => {
  const art = await signup('artist', 'Owner Band'), fol = await signup('listener', 'Follower Fan'), other = await signup('listener', 'Not Following');
  const t = await preview(art, { maxListens: 10 });
  await as(fol.cookie, `/api/artists/${art.user.id}/follow`, 'POST', {});
  await as(fol.cookie, `/api/tests/${t.id}/start`, 'POST', {});
  await as(other.cookie, `/api/tests/${t.id}/start`, 'POST', {});
  await post(`/api/tests/${t.id}/start`, { fanId: 'anon-listener-1' });
  const r = await (await as(art.cookie, `/api/tests/${t.id}/listeners`)).json();
  assert.strictEqual(r.total, 3); assert.strictEqual(r.otherAccounts, 1); assert.strictEqual(r.anonymous, 1);
  assert.strictEqual(r.followersTotal, 1);
  assert.deepStrictEqual(r.followers.map(f => f.name), ['Follower Fan']);
  assert.ok(!JSON.stringify(r).includes('Not Following'), 'non-followers are not named');
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}/listeners?key=${t.adminKey}`)).status, 401, 'the key link alone is not enough');
  assert.strictEqual((await as(fol.cookie, `/api/tests/${t.id}/listeners`)).status, 403);
  assert.strictEqual((await as(fol.cookie, `/api/tests/${t.id}/listeners?key=${t.adminKey}`)).status, 403, 'not even a fan holding the key');
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}/listeners`)).status, 401);
});

test('expiry at exactly N listens, same listener counted once, audio refused after expiry', async () => {
  const art = await signup('artist');
  const t = await preview(art, { maxListens: 2 });
  const start = fanId => post(`/api/tests/${t.id}/start`, { fanId });
  const a1 = await (await start('listener-one')).json();
  assert.strictEqual(a1.listensLeft, 1);
  assert.strictEqual((await (await start('listener-one')).json()).listensLeft, 1, 'same listener twice');
  const a2 = await (await start('listener-two')).json();
  assert.strictEqual(a2.listensLeft, 0);
  const third = await start('listener-three');
  assert.strictEqual(third.status, 410);
  // public info and audio protection
  const info = await (await fetch(`${BASE}/api/tests/${t.id}`)).json();
  assert.strictEqual(info.expired, true); assert.strictEqual(info.versions[0].audioUrl, null);
  const file = a1.audio[0].split('?')[0];
  assert.strictEqual((await fetch(BASE + file)).status, 403, 'unsigned url');
  assert.strictEqual((await fetch(BASE + a1.audio[0])).status, 200, 'someone who started can finish');
  assert.strictEqual((await fetch(BASE + file + '?t=' + a1.audio[0].split('t=')[1].replace(/.$/, 'x'))).status, 403, 'forged token');
  assert.strictEqual((await as(art.cookie, file)).status, 200, 'owner always hears it');
  // owner raises the limit: open again
  const p = await (await as(art.cookie, `/api/tests/${t.id}`, 'PATCH', { maxListens: 3 })).json();
  assert.strictEqual(p.expired, false); assert.strictEqual(p.listensLeft, 1);
  assert.strictEqual((await start('listener-three')).status, 200);
  // only the owner may PATCH
  const other = await signup('artist');
  assert.strictEqual((await as(other.cookie, `/api/tests/${t.id}`, 'PATCH', { maxListens: 100 })).status, 403);
  assert.strictEqual((await as(art.cookie, `/api/tests/${t.id}`, 'PATCH', { maxListens: 0 })).status, 400);
});

test('followers-only previews and owner dashboard without key', async () => {
  const art = await signup('artist'), fan = await signup('listener'), stranger = await signup('listener');
  const t = await preview(art, { visibility: 'followers' });
  assert.strictEqual((await post(`/api/tests/${t.id}/start`, { fanId: 'anon-12345' })).status, 403);
  assert.strictEqual((await as(stranger.cookie, `/api/tests/${t.id}/start`, 'POST', {})).status, 403);
  assert.strictEqual((await (await fetch(`${BASE}/api/artists/${art.user.id}`)).json()).previews.length, 0, 'hidden from strangers');
  await as(fan.cookie, `/api/artists/${art.user.id}/follow`, 'POST', {});
  assert.strictEqual((await as(fan.cookie, `/api/tests/${t.id}/start`, 'POST', {})).status, 200);
  // dashboard data: owner without ?key=, others not
  assert.strictEqual((await as(art.cookie, `/api/tests/${t.id}/results`)).status, 200);
  assert.strictEqual((await as(fan.cookie, `/api/tests/${t.id}/results`)).status, 403);
  for (const path of ['results', 'stats', 'ai', 'export.csv', 'listeners'])
    assert.strictEqual((await as(fan.cookie, `/api/tests/${t.id}/${path}?key=${t.adminKey}`)).status, 403, `${path}: fans never, even with the key`);
  const mine = await (await as(art.cookie, '/api/me/previews')).json();
  assert.strictEqual(mine.length, 1); assert.strictEqual(mine[0].visibility, 'followers'); assert.ok(mine[0].dashboardUrl.startsWith(`/d/${t.id}`));
  assert.strictEqual((await as(fan.cookie, '/api/me/previews')).status, 403);
});

test('old tests without an owner keep working as before', async () => {
  const t = await newTest();
  for (let v = 0; v < 2; v++)
    await fetch(`${BASE}/api/tests/${t.id}/versions/${v}/audio?key=${t.adminKey}&duration=1`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(64) });
  const info = await (await fetch(`${BASE}/api/tests/${t.id}`)).json();
  assert.strictEqual(info.owned, undefined);
  const s = await (await post(`/api/tests/${t.id}/start`, { fanId: 'old-fan-123' })).json();
  assert.strictEqual(s.listensLeft, null);
});

test('QR route returns an SVG made on our server', async () => {
  const r = await fetch(`${BASE}/qr.svg?data=${encodeURIComponent(BASE + '/t/abc')}`);
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /image\/svg\+xml/);
  assert.match(await r.text(), /^<svg/);
  assert.strictEqual((await fetch(`${BASE}/qr.svg`)).status, 400);
});

// ---------- #21 ranking + one vote per account ----------
async function threeVersionTest() {
  const r = await post('/api/tests', { artist: 'R', title: 'Rank me', versionCount: 3 });
  return r.json();
}
test('ranking: valid, invalid, old client with favorite only', async () => {
  const t = await threeVersionTest();
  const send = (fanId, body) => post(`/api/tests/${t.id}/sessions`, { fanId, events: [], reached: { 0: 60, 1: 60, 2: 60 }, ...body });
  for (const bad of [[0, 0, 1], [0, 1], [0, 1, 3], [0, 1, 2, 2], ['0', 1, 2], 'nope', [0, 1, -1]])
    assert.strictEqual((await send('rank-bad-fan', { ranking: bad })).status, 400, JSON.stringify(bad));
  assert.strictEqual((await send('rank-fan-001', { ranking: [2, 0, 1], favorite: 0 })).status, 201);
  assert.strictEqual((await send('rank-fan-002', { favorite: 1 })).status, 201);
  const res = await (await fetch(`${BASE}/api/tests/${t.id}/results?key=${t.adminKey}`)).json();
  assert.strictEqual(res.versions[2].votes, 1, 'favorite = ranking[0], not the favorite field');
  assert.strictEqual(res.versions[1].votes, 1);
  assert.deepStrictEqual(res.versions[2].rankDist, [1, 0, 0]);
  assert.strictEqual(res.versions[0].avgRank, 2);
  const st = await (await fetch(`${BASE}/api/tests/${t.id}/stats?key=${t.adminKey}`)).json();
  assert.strictEqual(st.ranking.count, 1);
  const csv = await (await fetch(`${BASE}/api/tests/${t.id}/export.csv?key=${t.adminKey}`)).text();
  assert.ok(csv.includes(',2,Version C,favorite,'));
});

test('one vote per account across devices; anonymous unchanged', async () => {
  const t = await threeVersionTest();
  const fan = await signup('listener');
  // "phone": logged in, its own fanId
  const a = await as(fan.cookie, `/api/tests/${t.id}/sessions`, 'POST', { fanId: 'phone-fan-0001', ranking: [0, 1, 2] });
  assert.strictEqual(a.status, 201);
  // "laptop": same account logs in again (new session cookie, new fanId, no hm_fan cookie)
  const login = await post('/api/auth/login', { email: fan.email, password: 'demo1234' });
  const laptop = cookieOf(login);
  const info = await (await as(laptop, `/api/tests/${t.id}`)).json();
  assert.strictEqual(info.alreadyVoted, true);
  const b = await as(laptop, `/api/tests/${t.id}/sessions`, 'POST', { fanId: 'laptop-fan-0002', ranking: [2, 1, 0] });
  assert.strictEqual(b.status, 409); assert.strictEqual((await b.json()).duplicate, true);
  const rv = await (await as(laptop, `/api/tests/${t.id}/reveal`)).json();
  assert.deepStrictEqual(rv.myRanking, [0, 1, 2]);
  assert.ok(!('crowdRanking' in rv), 'no crowd numbers for fans');
  // anonymous fans: still one per fanId, a different fanId may vote
  assert.strictEqual((await post(`/api/tests/${t.id}/sessions`, { fanId: 'anon-fan-0003', ranking: [1, 0, 2] })).status, 201);
  assert.strictEqual((await post(`/api/tests/${t.id}/sessions`, { fanId: 'anon-fan-0003', ranking: [1, 0, 2] })).status, 409);
  assert.strictEqual((await post(`/api/tests/${t.id}/sessions`, { fanId: 'anon-fan-0004', favorite: 2 })).status, 201);
});

// ---------- #30 reveal + show code ----------
test('reveal: a returning fan sees their own review, never the vote split', async () => {
  const t = await newTest();
  await post(`/api/tests/${t.id}/sessions`, { fanId: 'reveal-first-01', favorite: 0 });
  await post(`/api/tests/${t.id}/sessions`, { fanId: 'reveal-second-02', favorite: 1 });
  const rv = await (await fetch(`${BASE}/api/tests/${t.id}/reveal?fan=reveal-second-02`)).json();
  assert.strictEqual(rv.myPick, 1);
  assert.ok(!('fanNumber' in rv) && !('total' in rv) && rv.versions.every(v => !('share' in v) && !('votes' in v)));
  const info = await (await fetch(`${BASE}/api/tests/${t.id}`)).json();
  assert.ok(!('fans' in info), 'no review count on the fan page');
});

test('show code check: right, wrong, and limited guesses', async () => {
  const c = await (await post('/api/concerts', { artist: 'B', venue: 'V', setlist: 'One' })).json();
  const check = (code, h = {}) => fetch(`${BASE}/api/concerts/${c.id}/check-code`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify({ code }) });
  assert.deepStrictEqual(await (await check(c.code)).json(), { ok: true });
  const wrong = c.code === '1111' ? '2222' : '1111';
  const h = { 'X-Forwarded-For': '203.0.113.77' };
  for (let i = 0; i < 12; i++) assert.deepStrictEqual(await (await check(wrong, h)).json(), { ok: false });
  assert.strictEqual((await check(c.code, h)).status, 429, 'even the right code is refused after too many wrong ones');
  assert.strictEqual((await fetch(`${BASE}/api/concerts/${c.id}/reviews`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h },
    body: JSON.stringify({ code: c.code, fanId: 'gig-guesser-01', songs: { 0: { score: 5 } } }) })).status, 429);
  assert.strictEqual((await check(c.code)).status, 200, 'other clients unaffected');
});

// ---------- #25 backend fixes ----------
test('half-uploaded previews stay hidden and cannot start', async () => {
  const art = await signup('artist'), fan = await signup('listener');
  await as(fan.cookie, `/api/artists/${art.user.id}/follow`, 'POST', {});
  const r = await as(art.cookie, '/api/tests', 'POST', { title: 'Half', versionCount: 2 });
  const t = await r.json();
  await fetch(`${BASE}/api/tests/${t.id}/versions/0/audio?key=${t.adminKey}&duration=1`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(64) });
  assert.strictEqual((await (await as(fan.cookie, '/api/feed')).json()).length, 0, 'not in the feed');
  assert.strictEqual((await (await fetch(`${BASE}/api/artists/${art.user.id}`)).json()).previews.length, 0, 'not on the profile');
  const st = await as(fan.cookie, `/api/tests/${t.id}/start`, 'POST', {});
  assert.strictEqual(st.status, 409); assert.strictEqual((await st.json()).notReady, true);
  const info = await (await as(fan.cookie, `/api/tests/${t.id}`)).json();
  assert.strictEqual(info.ready, false); assert.strictEqual(info.canListen, false); assert.strictEqual(info.reason, 'not-ready');
  const mine = await (await as(art.cookie, '/api/me/previews')).json();
  assert.strictEqual(mine[0].ready, false, 'the studio can show "Upload incomplete"');
  await fetch(`${BASE}/api/tests/${t.id}/versions/1/audio?key=${t.adminKey}&duration=1`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(64) });
  assert.strictEqual((await (await as(fan.cookie, '/api/feed')).json()).length, 1, 'ready now');
  assert.strictEqual((await as(fan.cookie, `/api/tests/${t.id}/start`, 'POST', {})).status, 200);
});

test('viewer state before pressing play: login, not-following, expired, started', async () => {
  const art = await signup('artist'), fan = await signup('listener');
  const f = await preview(art, { visibility: 'followers', maxListens: 1 });
  const state = async (cookie, q = '') => { const j = await (await as(cookie || '', `/api/tests/${f.id}${q}`)).json(); return [j.canListen, j.reason, j.visibility]; };
  assert.deepStrictEqual(await state(''), [false, 'login', 'followers']);
  assert.deepStrictEqual(await state(fan.cookie), [false, 'not-following', 'followers']);
  await as(fan.cookie, `/api/artists/${art.user.id}/follow`, 'POST', {});
  assert.deepStrictEqual(await state(fan.cookie), [true, null, 'followers']);
  await as(fan.cookie, `/api/tests/${f.id}/start`, 'POST', {});        // uses the only listen
  assert.deepStrictEqual(await state(fan.cookie), [true, null, 'followers'], 'someone who started can finish');
  assert.deepStrictEqual(await state(art.cookie), [true, null, 'followers'], 'the owner can always listen');
  const other = await signup('listener');
  await as(other.cookie, `/api/artists/${art.user.id}/follow`, 'POST', {});
  assert.deepStrictEqual(await state(other.cookie), [false, 'expired', 'followers']);
  // anonymous fan identified by ?fan=
  const open = await preview(art, { maxListens: 1 });
  await post(`/api/tests/${open.id}/start`, { fanId: 'early-bird-001' });
  const j = await (await fetch(`${BASE}/api/tests/${open.id}?fan=early-bird-001`)).json();
  assert.strictEqual(j.canListen, true);
  assert.strictEqual((await (await fetch(`${BASE}/api/tests/${open.id}?fan=late-comer-002`)).json()).reason, 'expired');
});

test('signed audio refresh: /start again gives a started fan fresh links even after expiry', async () => {
  const art = await signup('artist');
  const t = await preview(art, { maxListens: 1 });
  const a = await (await post(`/api/tests/${t.id}/start`, { fanId: 'refresh-fan-01' })).json();
  const b = await post(`/api/tests/${t.id}/start`, { fanId: 'refresh-fan-01' });
  assert.strictEqual(b.status, 200);
  const urls = (await b.json()).audio;
  assert.strictEqual((await fetch(BASE + urls[0])).status, 200);
  assert.strictEqual(a.audio[0].split('?')[0], urls[0].split('?')[0]);
});

test('rate limits per client IP: tests, uploads, sign-ups; size cap per test', async () => {
  const ip = n => ({ 'X-Forwarded-For': `198.51.100.${n}` });
  const mk = h => fetch(`${BASE}/api/tests`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify({ artist: 'x', title: 'y' }) });
  for (let i = 0; i < 10; i++) assert.strictEqual((await mk(ip(1))).status, 201);
  const blocked = await mk(ip(1));
  assert.strictEqual(blocked.status, 429); assert.strictEqual((await blocked.json()).rateLimited, true);
  assert.strictEqual((await mk({ 'X-Forwarded-For': '6.6.6.6, 198.51.100.2' })).status, 201, 'only the last (proxy-added) address counts');
  assert.strictEqual((await mk({ 'X-Forwarded-For': '198.51.100.1, 198.51.100.3' })).status, 201, 'a forged first entry does not borrow a limit');
  const reg = n => fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ip(9) },
    body: JSON.stringify({ email: `rl${n}-${Date.now()}@test.hm`, password: 'demo1234', name: 'R', role: 'listener' }) });
  for (let i = 0; i < 5; i++) assert.strictEqual((await reg(i)).status, 201);
  assert.strictEqual((await reg(99)).status, 429);
  const t = await newTest();
  const up = (n, h) => fetch(`${BASE}/api/tests/${t.id}/versions/0/audio?key=${t.adminKey}`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav', ...h }, body: Buffer.alloc(16) });
  for (let i = 0; i < 40; i++) assert.strictEqual((await up(i, ip(20))).status, 200);
  assert.strictEqual((await up(41, ip(20))).status, 429);
});

test('size cap for all versions of one test together', async () => {
  const t = await newTest();
  const up = (v, bytes) => fetch(`${BASE}/api/tests/${t.id}/versions/${v}/audio?key=${t.adminKey}`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(bytes) });
  assert.strictEqual((await up(0, 600 * 1024)).status, 200);
  assert.strictEqual((await up(1, 600 * 1024)).status, 413, 'over 1 MB together (cap set to 1 MB for tests)');
  assert.strictEqual((await up(0, 700 * 1024)).status, 200, 'replacing a version does not count the old file');
  assert.strictEqual((await up(1, 200 * 1024)).status, 200);
});

test('studio list says which versions still need audio', async () => {
  const art = await signup('artist', 'Half Uploader');
  const r = await as(art.cookie, '/api/tests', 'POST', { title: 'Half', versionCount: 2 });
  const t = await r.json();
  await fetch(`${BASE}/api/tests/${t.id}/versions/0/audio?key=${t.adminKey}&duration=5`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(64) });
  let p = (await (await as(art.cookie, '/api/me/previews')).json()).find(x => x.id === t.id);
  assert.strictEqual(p.ready, false); assert.deepStrictEqual(p.missing, [1]); assert.strictEqual(p.versionLabels.length, 2);
  await fetch(`${BASE}/api/tests/${t.id}/versions/1/audio?key=${t.adminKey}&duration=5`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(64) });
  p = (await (await as(art.cookie, '/api/me/previews')).json()).find(x => x.id === t.id);
  assert.strictEqual(p.ready, true); assert.deepStrictEqual(p.missing, []);
});

// ---------- #36 rewards ----------
async function artistShow(art) {
  const r = await as(art.cookie, '/api/concerts', 'POST', { artist: art.user.name, venue: 'Club', setlist: 'One\nTwo\nThree' });
  return r.json();
}
test('points: earned when a review is saved, not for your own, not anonymous', async () => {
  const art = await signup('artist'), fan = await signup('listener');
  const t = await preview(art);
  const send = (cookie, fanId, body) => as(cookie, `/api/tests/${t.id}/sessions`, 'POST', { fanId, reached: { 0: 1, 1: 1 }, ranking: [1, 0], ...body });
  const r = await (await send(fan.cookie, 'pts-fan-0001', { ratings: { 0: { hook: 3, vocals: 4, production: 3, vibe: 4 }, 1: { hook: 4, vocals: 5, production: 4, vibe: 5 } },
    notes: [{ v: 1, t: 0.5, tag: 'hook', text: 'love the hook' }] })).json();
  assert.strictEqual(r.points.earned, 20); assert.strictEqual(r.points.balance, 20);
  const anon = await (await post(`/api/tests/${t.id}/sessions`, { fanId: 'pts-anon-0002', reached: { 0: 1, 1: 1 }, ranking: [0, 1] })).json();
  assert.strictEqual(anon.points.earned, 0); assert.match(anon.points.reason, /Log in/);
  const own = await (await send(art.cookie, 'pts-own-0003', {})).json();
  assert.strictEqual(own.points.earned, 0);
  const me = await (await as(fan.cookie, '/api/me/points')).json();
  assert.strictEqual(me.balance, 20); assert.strictEqual(me.today, 20); assert.strictEqual(me.dailyCap, 60);
  assert.strictEqual(me.history[0].kind, 'track');
});

test('daily cap: 60 points a day, the review still counts', async () => {
  const art = await signup('artist'), fan = await signup('listener');
  let last;
  for (let i = 0; i < 4; i++) {
    const t = await preview(art);
    last = await (await as(fan.cookie, `/api/tests/${t.id}/sessions`, 'POST', { fanId: `cap-fan-${i}-xyz`, reached: { 0: 1, 1: 1 }, ranking: [0, 1],
      ratings: { 0: { hook: 3, vocals: 4, production: 2, vibe: 3 }, 1: { hook: 4, vocals: 3, production: 5, vibe: 4 } }, notes: [{ v: 0, t: 0.2, tag: 'vibe' }] })).json();
    assert.strictEqual(last.ok, true);
  }
  assert.strictEqual(last.points.earned, 0); assert.match(last.points.reason, /Daily limit/);
  assert.strictEqual(last.points.balance, 60);
});

test('concert: owner, one review per account, points, reviewsFromAccounts', async () => {
  const art = await signup('artist'), fan = await signup('listener');
  const c = await artistShow(art);
  const mine = await (await as(art.cookie, '/api/me/concerts')).json();
  assert.strictEqual(mine[0].id, c.id);
  const body = { code: c.code, fanId: 'gig-pts-0001', songs: { 0: { score: 4 }, 1: { score: 5 }, 2: { score: 3 } }, criteria: { sound: 4 }, comment: 'Brilliant night, great sound' };
  const r = await (await as(fan.cookie, `/api/concerts/${c.id}/reviews`, 'POST', body)).json();
  assert.strictEqual(r.points.earned, 20);
  assert.strictEqual((await as(fan.cookie, `/api/concerts/${c.id}/reviews`, 'POST', { ...body, fanId: 'gig-pts-0002' })).status, 409, 'same account, other device');
  const res = await (await as(art.cookie, `/api/concerts/${c.id}/results`)).json();
  assert.strictEqual(res.reviewsFromAccounts, 1, 'owner sees results without the key');
});

test('rewards: create, list, claim (402/410/409), last ticket, cancel refunds, not yours', async () => {
  const art = await signup('artist', 'Ticket Artist'), other = await signup('artist');
  const c = await artistShow(art);
  assert.strictEqual((await as(other.cookie, '/api/rewards', 'POST', { title: 'x', stock: 1, concertId: c.id })).status, 404, "someone else's show");
  assert.strictEqual((await as(art.cookie, '/api/rewards', 'POST', { title: 'x', stock: 0 })).status, 400);
  const rw = await (await as(art.cookie, '/api/rewards', 'POST', { title: 'Free ticket', concertId: c.id, cost: 20, stock: 1 })).json();
  assert.strictEqual(rw.left, 1); assert.strictEqual(rw.concert.id, c.id);
  const pub = await (await fetch(`${BASE}/api/rewards?artist=${art.user.id}`)).json();
  assert.strictEqual(pub.length, 1); assert.strictEqual(pub[0].artistName, 'Ticket Artist');

  // two fans earn 20 points each (one full track test)
  const earn = async fan => { const t = await preview(art); await as(fan.cookie, `/api/tests/${t.id}/sessions`, 'POST', { fanId: `earn-${fan.user.id}`, reached: { 0: 1, 1: 1 }, ranking: [0, 1],
    ratings: { 0: { hook: 3, vocals: 4, production: 2, vibe: 3 }, 1: { hook: 4, vocals: 3, production: 5, vibe: 4 } }, notes: [{ v: 0, t: 0.2, tag: 'vibe' }] }); };
  const a = await signup('listener'), b = await signup('listener'), poor = await signup('listener');
  const p402 = await as(poor.cookie, `/api/rewards/${rw.id}/claim`, 'POST', {});
  assert.strictEqual(p402.status, 402); assert.strictEqual((await p402.json()).missing, 20);
  await earn(a); await earn(b);
  const [ra, rb] = await Promise.all([as(a.cookie, `/api/rewards/${rw.id}/claim`, 'POST', {}), as(b.cookie, `/api/rewards/${rw.id}/claim`, 'POST', {})]);
  const statuses = [ra.status, rb.status].sort();
  assert.deepStrictEqual(statuses, [201, 410], 'only one fan gets the last ticket');
  const winner = ra.status === 201 ? a : b, win = await (ra.status === 201 ? ra : rb).json();
  assert.match(win.voucher.code, /^[A-HJ-NP-Z2-9]{8}$/); assert.strictEqual(win.balance, 0);
  assert.match(decodeURIComponent(win.qr), /\/check\?code=/, 'the QR opens the door check');
  assert.strictEqual((await as(winner.cookie, `/api/rewards/${rw.id}/claim`, 'POST', {})).status, 410);
  const vs = await (await as(winner.cookie, '/api/me/vouchers')).json();
  assert.strictEqual(vs[0].status, 'issued');
  // door: only the artist who gave it, once
  assert.strictEqual((await as(other.cookie, `/api/vouchers/${win.voucher.code}/redeem`, 'POST', {})).status, 404);
  const door = await as(art.cookie, `/api/vouchers/${win.voucher.code}/redeem`, 'POST', {});
  assert.strictEqual(door.status, 200); assert.strictEqual((await door.json()).listenerName, winner.user.name);
  const again = await as(art.cookie, `/api/vouchers/${win.voucher.code.toLowerCase()}/redeem`, 'POST', {});
  assert.strictEqual(again.status, 409); assert.ok((await again.json()).redeemedAt);
  assert.strictEqual((await as(art.cookie, `/api/vouchers/${win.voucher.code}/revoke`, 'POST', {})).status, 409, 'a used ticket cannot be taken back');
  // cancel: a second reward, claimed then given back
  const rw2 = await (await as(art.cookie, '/api/rewards', 'POST', { title: 'Poster', cost: 20, stock: 5 })).json();
  const loser = winner === a ? b : a;
  const cl = await (await as(loser.cookie, `/api/rewards/${rw2.id}/claim`, 'POST', {})).json();
  assert.strictEqual(cl.balance, 0);
  assert.strictEqual((await as(loser.cookie, `/api/rewards/${rw2.id}/claim`, 'POST', {})).status, 409, 'one voucher per reward');
  const back = await (await as(loser.cookie, `/api/vouchers/${cl.voucher.code}/cancel`, 'POST', {})).json();
  assert.strictEqual(back.balance, 20); assert.strictEqual(back.voucher.status, 'cancelled');
  const mine = await (await as(art.cookie, '/api/me/rewards')).json();
  const r2 = mine.find(x => x.id === rw2.id);
  assert.strictEqual(r2.left, 5); assert.strictEqual(r2.vouchers[0].status, 'cancelled');
  const r1 = mine.find(x => x.id === rw.id);
  assert.strictEqual(r1.vouchers[0].userName, winner.user.name); assert.strictEqual(r1.vouchers[0].gifted, false);
  // owner edits; stock can't go below what's claimed
  assert.strictEqual((await as(art.cookie, `/api/rewards/${rw.id}`, 'PATCH', { stock: 0 })).status, 400);
  assert.strictEqual((await as(other.cookie, `/api/rewards/${rw.id}`, 'PATCH', { stock: 9 })).status, 404);
  assert.strictEqual((await (await as(art.cookie, `/api/rewards/${rw.id}`, 'PATCH', { stock: 3 })).json()).left, 2);
});

test('tickets by hand: top fans list, give (no points), guest list, take back, owner only', async () => {
  const art = await signup('artist', 'Loyal Artist'), other = await signup('artist');
  const loyal = await signup('listener', 'Loyal Fan'), casual = await signup('listener', 'Casual Fan');
  await as(loyal.cookie, `/api/artists/${art.user.id}/follow`, 'POST', {});
  const review = async (fan, n) => { for (let i = 0; i < n; i++) { const t = await preview(art); await as(fan.cookie, `/api/tests/${t.id}/sessions`, 'POST', { fanId: `l-${fan.user.id}-${i}`, reached: { 0: 1, 1: 1 }, ranking: [0, 1] }); } };
  await review(loyal, 2); await review(casual, 1);
  assert.strictEqual((await as(loyal.cookie, '/api/me/fans')).status, 403, 'fans have no fan list');
  const fans = await (await as(art.cookie, '/api/me/fans')).json();
  assert.deepStrictEqual(fans.map(f => f.name), ['Loyal Fan', 'Casual Fan'], 'most loyal first');
  assert.strictEqual(fans[0].tracks, 2); assert.strictEqual(fans[0].follower, true); assert.deepStrictEqual(fans[0].tickets, []);
  assert.deepStrictEqual(await (await as(other.cookie, '/api/me/fans')).json(), [], 'only your own fans');

  const rw = await (await as(art.cookie, '/api/rewards', 'POST', { title: 'VIP ticket', cost: 500, stock: 1 })).json();
  assert.strictEqual((await as(other.cookie, `/api/rewards/${rw.id}/give`, 'POST', { userId: loyal.user.id })).status, 404, 'not your tickets');
  assert.strictEqual((await as(art.cookie, `/api/rewards/${rw.id}/give`, 'POST', { userId: other.user.id })).status, 400, 'only fan accounts');
  const g = await as(art.cookie, `/api/rewards/${rw.id}/give`, 'POST', { userId: loyal.user.id });
  assert.strictEqual(g.status, 201);
  const gv = await g.json();
  assert.strictEqual(gv.voucher.gifted, true); assert.strictEqual(gv.reward.left, 0);
  assert.strictEqual((await as(art.cookie, `/api/rewards/${rw.id}/give`, 'POST', { userId: casual.user.id })).status, 410, 'none left');
  assert.strictEqual((await (await as(loyal.cookie, '/api/me/points')).json()).balance > 0, true, 'a gift costs no points');
  const mine = await (await as(loyal.cookie, '/api/me/vouchers')).json();
  assert.strictEqual(mine[0].gifted, true); assert.strictEqual(mine[0].reward.title, 'VIP ticket');
  const list = (await (await as(art.cookie, '/api/me/rewards')).json())[0];
  assert.strictEqual(list.vouchers[0].userName, 'Loyal Fan'); assert.strictEqual(list.vouchers[0].gifted, true);
  assert.strictEqual((await (await as(art.cookie, '/api/me/fans')).json())[0].tickets[0].title, 'VIP ticket');
  // take back
  assert.strictEqual((await as(other.cookie, `/api/vouchers/${gv.voucher.code}/revoke`, 'POST', {})).status, 404);
  const back = await (await as(art.cookie, `/api/vouchers/${gv.voucher.code}/revoke`, 'POST', {})).json();
  assert.strictEqual(back.reward.left, 1);
  assert.strictEqual((await as(art.cookie, `/api/vouchers/${gv.voucher.code}/revoke`, 'POST', {})).status, 409);
  assert.strictEqual((await as(art.cookie, `/api/rewards/${rw.id}/give`, 'POST', { userId: loyal.user.id })).status, 201, 'can give again');
});

test('dev points route only works locally outside production', async () => {
  const fan = await signup('listener');
  const r = await post('/api/dev/points', { email: fan.email, points: 85 });
  assert.strictEqual(r.status, 200); assert.strictEqual((await r.json()).balance, 85);
  const out = await fetch(`${BASE}/api/dev/points`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9' }, body: JSON.stringify({ email: fan.email, points: 5 }) });
  assert.strictEqual(out.status, 404);
});

// ---------- #46 AI setup assistant ----------
test('assistant: plan, edit, apply once, owner only, show linked to its tickets', async () => {
  const art = await signup('artist', 'AI Artist'), fan = await signup('listener'), other = await signup('artist');
  assert.strictEqual((await as(fan.cookie, '/api/assistant/plans', 'POST', { prompt: 'set things up' })).status, 403);
  assert.strictEqual((await as(art.cookie, '/api/assistant/plans', 'POST', { prompt: 'hi' })).status, 400);
  mockPlan = { summary: 'Test your single and reward fans', questions: ['Which date?'], actions: [
    { type: 'create_preview', ref: 'p1', title: 'Neon Rain', versions: 3, labels: ['Original', 'Radio', 'Acoustic'], visibility: 'followers', maxListens: 300, why: 'w' },
    { type: 'create_concert', ref: 'c1', venue: 'Hala 7', date: '20 Dec', setlist: ['Neon Rain', 'Glass Heart'], why: 'w' },
    { type: 'create_reward', title: 'Free ticket', cost: 100, stock: 10, concertRef: 'c1', why: 'w' },
    { type: 'update_profile', bio: 'Synth-pop from București', why: 'w' },
  ] };
  const r = await as(art.cookie, '/api/assistant/plans', 'POST', { prompt: 'I have 3 mixes of Neon Rain, followers only, 300 listens, Hala 7, 10 tickets' });
  assert.strictEqual(r.status, 201);
  const plan = await r.json();
  assert.strictEqual(plan.source, 'deepseek'); assert.strictEqual(plan.status, 'draft'); assert.strictEqual(plan.actions.length, 4);
  assert.strictEqual(plan.url, `/assistant?plan=${plan.id}`);
  assert.strictEqual((await as(other.cookie, `/api/assistant/plans/${plan.id}`)).status, 404, 'not your plan');
  assert.strictEqual((await as(other.cookie, `/api/assistant/plans/${plan.id}/apply`, 'POST', {})).status, 404);
  // the artist unticks the bio and edits the listen limit (an out-of-range edit gets clamped)
  const edited = plan.actions.map(a => a.type === 'update_profile' ? { ...a, include: false } : a.type === 'create_preview' ? { ...a, maxListens: 999999 } : a);
  const ap = await (await as(art.cookie, `/api/assistant/plans/${plan.id}/apply`, 'POST', { actions: edited })).json();
  assert.strictEqual(ap.status, 'applied'); assert.strictEqual(ap.results.length, 3); assert.ok(ap.results.every(x => x.ok));
  const mine = await (await as(art.cookie, '/api/me/previews')).json();
  const pv = mine.find(x => x.title === 'Neon Rain');
  assert.strictEqual(pv.visibility, 'followers'); assert.strictEqual(pv.maxListens, 10000); assert.strictEqual(pv.ready, false, 'audio still to upload');
  const shows = await (await as(art.cookie, '/api/me/concerts')).json();
  const rewards = await (await as(art.cookie, '/api/me/rewards')).json();
  assert.strictEqual(rewards[0].concert.id, shows[0].id, 'ticket linked to the new show');
  assert.strictEqual((await (await as(art.cookie, '/api/me')).json()).user.bio, '', 'untick = not applied');
  assert.strictEqual((await as(art.cookie, `/api/assistant/plans/${plan.id}/apply`, 'POST', {})).status, 409, 'applied once');
});

test('assistant: falls back to rules when DeepSeek is down; discard changes nothing', async () => {
  const art = await signup('artist');
  mockFail = true;
  const plan = await (await as(art.cookie, '/api/assistant/plans', 'POST', { prompt: 'Test 2 versions of "Glass Heart", only my followers, 50 listens' })).json();
  mockFail = false;
  assert.strictEqual(plan.source, 'rules'); assert.ok(plan.error);
  assert.strictEqual(plan.actions[0].title, 'Glass Heart'); assert.strictEqual(plan.actions[0].maxListens, 50);
  const d = await (await as(art.cookie, `/api/assistant/plans/${plan.id}/discard`, 'POST', {})).json();
  assert.strictEqual(d.status, 'discarded');
  assert.strictEqual((await (await as(art.cookie, '/api/me/previews')).json()).length, 0);
  assert.strictEqual((await as(art.cookie, `/api/assistant/plans/${plan.id}/apply`, 'POST', {})).status, 409);
});

test('assistant: change a plan by talking to it ("make it 500 listens")', async () => {
  const art = await signup('artist');
  mockPlan = { summary: 'v1', actions: [{ type: 'create_preview', title: 'Glass Heart', versions: 2, visibility: 'link', maxListens: 300 }] };
  const first = await (await as(art.cookie, '/api/assistant/plans', 'POST', { prompt: 'Test 2 versions of Glass Heart, 300 listens' })).json();
  mockPlan = { summary: 'v2', actions: [{ type: 'create_preview', title: 'Glass Heart', versions: 2, visibility: 'link', maxListens: 500 }] };
  const r = await as(art.cookie, '/api/assistant/plans', 'POST', { prompt: 'make it 500 listens', refine: first.id });
  assert.strictEqual(r.status, 201);
  const second = await r.json();
  assert.strictEqual(second.parentId, first.id); assert.deepStrictEqual(second.changes, ['make it 500 listens']);
  assert.strictEqual(second.prompt, first.prompt, 'keeps the original request');
  assert.strictEqual(second.actions[0].maxListens, 500);
  // the model got the earlier plan and the change
  const msgs = mockLast.messages;
  assert.strictEqual(msgs[2].role, 'assistant'); assert.ok(msgs[2].content.includes('"maxListens":300'));
  assert.ok(msgs[3].content.includes('make it 500 listens'));
  assert.strictEqual((await (await as(art.cookie, `/api/assistant/plans/${first.id}`)).json()).status, 'replaced');
  assert.strictEqual((await as(art.cookie, `/api/assistant/plans/${first.id}/apply`, 'POST', {})).status, 409, 'the old version cannot be applied');
  assert.strictEqual((await as(art.cookie, '/api/assistant/plans', 'POST', { prompt: 'again', refine: first.id })).status, 409);
  const other = await signup('artist');
  assert.strictEqual((await as(other.cookie, '/api/assistant/plans', 'POST', { prompt: 'steal it', refine: second.id })).status, 404);
});

async function chat(cookie, messages) {
  const r = await as(cookie, '/api/assistant/chat', 'POST', { messages });
  if (r.status !== 200) return { status: r.status };
  const events = (await r.text()).trim().split('\n').map(l => JSON.parse(l));
  return { status: 200, events, text: events.filter(e => e.t === 'delta').map(e => e.text).join(''), plan: (events.find(e => e.t === 'plan') || {}).plan,
    next: (events.find(e => e.t === 'next') || {}).items, done: events.find(e => e.t === 'done') };
}

test('chat: streams markdown, plan + next blocks hidden, plan becomes a draft', async () => {
  const art = await signup('artist', 'Chat Artist');

  assert.strictEqual((await as(art.cookie, '/api/assistant/chat', 'POST', { messages: [] })).status, 400);
  assert.strictEqual((await as(art.cookie, '/api/assistant/chat', 'POST', { messages: [{ role: 'assistant', content: 'x' }] })).status, 400, 'must end with the artist');

  mockChat = 'Points come from **serious reviews**.\n\n- one\n- two';
  const q = await chat(art.cookie, [{ role: 'user', content: 'how do points work?' }]);
  assert.strictEqual(q.text, mockChat); assert.strictEqual(q.plan, undefined); assert.strictEqual(q.done.source, 'deepseek');
  assert.strictEqual(mockLast.stream, true); assert.ok(mockLast.messages[0].content.includes('Chat Artist'), 'gets the artist context');

  mockChat = 'Here is my proposal: **3 versions, followers only**.\n\n```plan\n' + JSON.stringify({ summary: 's', actions: [
    { type: 'create_preview', ref: 'p1', title: 'Ultima tura', versions: 3, labels: ['A', 'B', 'C'], visibility: 'followers', maxListens: 99999 },
    { type: 'delete_everything' }] }) + '\n```\n```next\n["Add a ticket?", "Make it 500 listens"]\n```';
  const s = await chat(art.cookie, [{ role: 'user', content: 'set up Ultima tura, 3 versions, followers only' }]);
  assert.strictEqual(s.text, 'Here is my proposal: **3 versions, followers only**.', 'the JSON never reaches the artist');
  assert.ok(s.plan && s.plan.id); assert.strictEqual(s.plan.status, 'draft');
  assert.deepStrictEqual(s.next, ['Add a ticket?', 'Make it 500 listens'], 'follow-up chips');
  assert.strictEqual(s.plan.actions.length, 1, 'unknown actions dropped'); assert.strictEqual(s.plan.actions[0].maxListens, 10000, 'clamped');
  assert.strictEqual((await (await as(art.cookie, '/api/me/previews')).json()).length, 0, 'nothing created before Apply');
  const ap = await (await as(art.cookie, `/api/assistant/plans/${s.plan.id}/apply`, 'POST', {})).json();
  assert.strictEqual(ap.status, 'applied');
  assert.strictEqual((await (await as(art.cookie, '/api/me/previews')).json())[0].title, 'Ultima tura');
});

test('chat: falls back to a rules answer (and plan) when DeepSeek is down', async () => {
  const art = await signup('artist');
  mockFail = true;
  const a = await chat(art.cookie, [{ role: 'user', content: 'Vreau să testez "Glass Heart" cu 2 versiuni, doar pentru urmăritori' }]);
  const b = await chat(art.cookie, [{ role: 'user', content: 'cum funcționează punctele?' }]);
  mockFail = false;
  assert.strictEqual(a.done.source, 'rules'); assert.ok(a.plan); assert.strictEqual(a.plan.actions[0].title, 'Glass Heart'); assert.strictEqual(a.plan.actions[0].visibility, 'followers');
  assert.ok(/Punctele/.test(b.text)); assert.strictEqual(b.plan, undefined);
});

test('chat: only logged-in artists get the assistant (fans 403, visitors 401)', async () => {
  const fan = await signup('listener', 'Fan Test');
  assert.strictEqual((await as(fan.cookie, '/api/assistant/chat', 'POST', { messages: [{ role: 'user', content: 'hi' }] })).status, 403);
  assert.strictEqual((await as(null, '/api/assistant/chat', 'POST', { messages: [{ role: 'user', content: 'what is this?' }] })).status, 401);
});

test('chat: artist context has real stats and the page they are on', async () => {
  const art = await signup('artist', 'Stats Artist');
  const t = await (await as(art.cookie, '/api/tests', 'POST', { title: 'Neon', versionCount: 2, labels: ['Club', 'Radio'] })).json();
  mockChat = 'ok';
  await chat(art.cookie, [{ role: 'user', content: 'how is it going?' }]).then(() => {});
  const r = await as(art.cookie, '/api/assistant/chat', 'POST', { messages: [{ role: 'user', content: 'explain' }], page: `/d/${t.id}` });
  await r.text();
  const sys = mockLast.messages[0].content;
  assert.ok(sys.includes('Preview "Neon"') && sys.includes(`id ${t.id}`)); assert.ok(sys.includes('AUDIO NOT UPLOADED YET'));
  assert.ok(sys.includes(`looking at the dashboard of "Neon"`));
});

// ---------- profile photos ----------
test('profile photo: upload, shown on profile/preview/listeners, replaced, removed; only real images', async () => {
  const artist = await signup('artist'), fan = await signup('listener');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
  const put = (who, body, type) => fetch(`${BASE}/api/me/avatar`, { method: 'PUT', body, headers: { 'Content-Type': type, Cookie: who.cookie } });
  assert.strictEqual((await fetch(`${BASE}/api/me/avatar`, { method: 'PUT', body: png, headers: { 'Content-Type': 'image/png' } })).status, 401);
  assert.strictEqual((await put(artist, Buffer.from('<svg onload="alert(1)"/>'), 'image/svg+xml')).status, 415);
  assert.strictEqual((await put(artist, Buffer.from('not really a png at all'), 'image/png')).status, 415);

  let r = await put(artist, png, 'image/png');
  assert.strictEqual(r.status, 200);
  const first = (await r.json()).user.avatarUrl;
  assert.match(first, /^\/avatars\/[\w-]+\.png$/);
  const img = await fetch(BASE + first);
  assert.strictEqual(img.status, 200);
  assert.strictEqual(img.headers.get('content-type'), 'image/png');
  assert.match(img.headers.get('cache-control'), /immutable/);

  // the photo travels with the artist: profile, previews, and the "followers who listened" list
  const prof = await (await fetch(`${BASE}/api/artists/${artist.user.id}`)).json();
  assert.strictEqual(prof.artist.avatarUrl, first);
  const t = await preview(artist);
  assert.strictEqual((await (await as(artist.cookie, '/api/me/previews')).json())[0].artistAvatar, first);
  await put(fan, png, 'image/png');
  await as(fan.cookie, `/api/artists/${artist.user.id}/follow`, 'POST', {});
  await as(fan.cookie, `/api/tests/${t.id}/start`, 'POST', { fanId: 'f-avatar' });
  const ls = await (await as(artist.cookie, `/api/tests/${t.id}/listeners`)).json();
  assert.match(ls.followers[0].avatarUrl, /^\/avatars\//);

  // a new upload replaces the file; removing clears it
  r = await put(artist, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]), 'image/jpeg');
  const second = (await r.json()).user.avatarUrl;
  assert.match(second, /\.jpg$/);
  assert.notStrictEqual(second, first);
  await new Promise(res => setTimeout(res, 50));
  assert.strictEqual((await fetch(BASE + first)).status, 404);
  r = await as(artist.cookie, '/api/me/avatar', 'DELETE');
  assert.strictEqual((await r.json()).user.avatarUrl, null);
  assert.strictEqual((await fetch(`${BASE}/avatars/../db.json`)).status, 404);
});

async function readyTest() {
  const t = await threeVersionTest();
  for (let v = 0; v < 3; v++)
    await fetch(`${BASE}/api/tests/${t.id}/versions/${v}/audio?key=${t.adminKey}&duration=60`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(64) });
  return t;
}
test('trust: careless or rushed reviews are left out of the numbers (all=1 shows them), with the reasons', async () => {
  const t = await readyTest();
  const good = fanId => post(`/api/tests/${t.id}/sessions`, { fanId, events: [], reached: { 0: 60, 1: 60, 2: 60 }, ranking: [0, 1, 2] });
  await good('trust-fan-0001'); await good('trust-fan-0002');
  await post(`/api/tests/${t.id}/sessions`, { fanId: 'trust-fan-0003', events: [], reached: {}, ranking: [2, 1, 0] }); // heard nothing
  // rushed: pressed play, then "heard" 3 minutes in 1 second
  await post(`/api/tests/${t.id}/start`, { fanId: 'trust-fan-0004' });
  const r4 = await post(`/api/tests/${t.id}/sessions`, { fanId: 'trust-fan-0004', events: [], reached: { 0: 60, 1: 60, 2: 60 }, ranking: [2, 1, 0] });
  assert.strictEqual(r4.status, 201);
  const res = await (await fetch(`${BASE}/api/tests/${t.id}/results?key=${t.adminKey}`)).json();
  assert.deepStrictEqual([res.trust.total, res.trust.authentic, res.trust.excluded, res.trust.share], [4, 2, 2, 50]);
  assert.strictEqual(res.trust.why['too-fast'], 1);
  assert.strictEqual(res.versions[0].votes, 2); assert.strictEqual(res.versions[2].votes, 0, 'untrusted votes are not counted');
  const all = await (await fetch(`${BASE}/api/tests/${t.id}/results?key=${t.adminKey}&all=1`)).json();
  assert.strictEqual(all.versions[2].votes, 2); assert.strictEqual(all.trust.showingAll, true);
});

test('live taps: relayed to the dashboard stream only after play, rate limited, never stored', async () => {
  const t = await readyTest();
  assert.strictEqual((await post(`/api/tests/${t.id}/tap`, { fanId: 'live-fan-0001', v: 0, t: 3, type: 'love' })).status, 403, 'press play first');
  await post(`/api/tests/${t.id}/start`, { fanId: 'live-fan-0001' });
  const ctl = new AbortController(), got = [];
  const stream = await fetch(`${BASE}/api/tests/${t.id}/stream?key=${t.adminKey}`, { signal: ctl.signal });
  const reader = stream.body.getReader(), dec = new TextDecoder();
  const reading = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; got.push(dec.decode(value)); } } catch {} })();
  await new Promise(r => setTimeout(r, 100));
  assert.strictEqual((await post(`/api/tests/${t.id}/tap`, { fanId: 'live-fan-0001', v: 1, t: 12.34, type: 'love' })).status, 204);
  assert.strictEqual((await post(`/api/tests/${t.id}/tap`, { fanId: 'live-fan-0001', v: 1, t: 12.5, type: 'love' })).status, 429, 'too soon');
  assert.strictEqual((await post(`/api/tests/${t.id}/tap`, { fanId: 'live-fan-0001', v: 9, t: 1, type: 'love' })).status, 400);
  await new Promise(r => setTimeout(r, 150)); ctl.abort(); await reading;
  const text = got.join('');
  assert.match(text, /event: tap\ndata: \{"v":1,"t":12.3,"type":"love","listening":1\}/);
  const res = await (await fetch(`${BASE}/api/tests/${t.id}/results?key=${t.adminKey}`)).json();
  assert.strictEqual(res.trust.total, 0, 'taps alone are not a review');
});

test('released: fans who ranked it #1 (trusted, logged in) get +25 and a "you called it"; once only', async () => {
  const art = await signup('artist', 'Release Artist');
  const t = await (await as(art.cookie, '/api/tests', 'POST', { title: 'Comet', versionCount: 2, labels: ['Dark', 'Bright'] })).json();
  const right = await signup('listener', 'Right Fan'), wrong = await signup('listener', 'Wrong Fan');
  await as(right.cookie, `/api/tests/${t.id}/sessions`, 'POST', { fanId: 'rel-fan-0001', reached: { 0: 60, 1: 60 }, ranking: [1, 0] });
  await as(wrong.cookie, `/api/tests/${t.id}/sessions`, 'POST', { fanId: 'rel-fan-0002', reached: { 0: 60, 1: 60 }, ranking: [0, 1] });
  const before = (await (await as(right.cookie, '/api/me/points')).json()).balance;
  assert.strictEqual((await as(right.cookie, `/api/tests/${t.id}/release`, 'POST', { version: 1 })).status, 404, 'only the artist');
  assert.strictEqual((await as(art.cookie, `/api/tests/${t.id}/release`, 'POST', { version: 5 })).status, 400);
  const r = await (await as(art.cookie, `/api/tests/${t.id}/release`, 'POST', { version: 1 })).json();
  assert.strictEqual(r.calledIt, 1); assert.strictEqual(r.label, 'Bright');
  assert.strictEqual((await as(art.cookie, `/api/tests/${t.id}/release`, 'POST', { version: 0 })).status, 409, 'once');
  assert.strictEqual((await (await as(right.cookie, '/api/me/points')).json()).balance, before + 25);
  const news = await (await as(right.cookie, '/api/me/news')).json();
  assert.strictEqual(news[0].kind, 'called-it'); assert.strictEqual(news[0].label, 'Bright'); assert.strictEqual(news[0].seen, false);
  await as(right.cookie, '/api/me/news/seen', 'POST', {});
  assert.strictEqual((await (await as(right.cookie, '/api/me/news')).json())[0].seen, true);
  assert.deepStrictEqual(await (await as(wrong.cookie, '/api/me/news')).json(), []);
  const res = await (await as(art.cookie, `/api/tests/${t.id}/results`)).json();
  assert.strictEqual(res.test.released.v, 1);
});

test('sections: artist marks Intro/Chorus per version; validated; returned with the results', async () => {
  const t = await readyTest();
  const put = (body, k = t.adminKey) => fetch(`${BASE}/api/tests/${t.id}/sections?key=${k}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.strictEqual((await put({ version: 0, sections: [{ at: 0, name: 'Intro' }] }, 'wrong')).status, 404);
  assert.strictEqual((await put({ version: 7, sections: [] })).status, 400);
  assert.strictEqual((await put({ version: 0, sections: [{ at: 999, name: 'Late' }] })).status, 400, 'inside the track');
  const ok = await (await put({ version: 0, sections: [{ at: 30, name: '  Chorus ' }, { at: 0, name: 'Intro' }, { at: 30, name: 'dup' }] })).json();
  assert.deepStrictEqual(ok.sections, [{ at: 0, name: 'Intro' }, { at: 30, name: 'Chorus' }]);
  const res = await (await fetch(`${BASE}/api/tests/${t.id}/results?key=${t.adminKey}`)).json();
  assert.deepStrictEqual(res.test.versions[0].sections.map(x => x.name), ['Intro', 'Chorus']);
  assert.deepStrictEqual(res.test.versions[1].sections, []);
});

test('segments: followers vs new listeners; the owner dashboard gets playable signed audio', async () => {
  const art = await signup('artist', 'Seg Artist'), fol = await signup('listener'), stranger = await signup('listener');
  const t = await preview(art);
  await as(fol.cookie, `/api/artists/${art.user.id}/follow`, 'POST', {});
  await as(fol.cookie, `/api/tests/${t.id}/sessions`, 'POST', { fanId: 'seg-fan-0001', reached: { 0: 1, 1: 1 }, ranking: [0, 1] });
  await as(stranger.cookie, `/api/tests/${t.id}/sessions`, 'POST', { fanId: 'seg-fan-0002', reached: { 0: 1, 1: 1 }, ranking: [1, 0] });
  await post(`/api/tests/${t.id}/sessions`, { fanId: 'seg-fan-0003', reached: { 0: 1, 1: 1 }, ranking: [1, 0] });
  const res = await (await as(art.cookie, `/api/tests/${t.id}/results`)).json();
  assert.strictEqual(res.segments.followers.n, 1); assert.strictEqual(res.segments.followers.winner, 0);
  assert.strictEqual(res.segments.newcomers.n, 2); assert.strictEqual(res.segments.newcomers.winner, 1);
  const url = res.test.versions[0].audioUrl;
  assert.match(url, /^\/audio\/.+\?t=/, 'signed for this dashboard');
  assert.strictEqual((await fetch(`${BASE}${url}`)).status, 200, 'plays without being logged in (key link)');
});

test('listeners: hitmakers and mavericks across previews, ?who= lens on results and stats, preview genres', async () => {
  const tests = [];
  for (let i = 0; i < 5; i++) tests.push(await readyTest());
  const g = await fetch(`${BASE}/api/tests/${tests[0].id}/genres?key=${tests[0].adminKey}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ genres: ['rock'] }) });
  assert.strictEqual(g.status, 200); assert.deepStrictEqual((await g.json()).genres, ['rock']);
  const bad = await fetch(`${BASE}/api/tests/${tests[0].id}/genres?key=${tests[0].adminKey}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ genres: ['polka'] }) });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await fetch(`${BASE}/api/tests/${tests[0].id}/genres?key=nope`, { method: 'PUT', body: '{}' })).status, 404);
  const send = (t, fanId, ranking) => post(`/api/tests/${t.id}/sessions`, { fanId, events: [{ v: 0, t: 5, type: 'love' }], reached: { 0: 60, 1: 60, 2: 60 }, ranking });
  for (const [i, t] of tests.entries()) {
    for (let c = 0; c < 5; c++) await send(t, `lens-crowd-000${c}`, (c + i) % 3 === 0 ? [1, 0, 2] : [0, 1, 2]);
    await send(t, 'lens-hit-0001', [0, 1, 2]);
    await send(t, 'lens-mav-0001', [2, 1, 0]);
  }
  const last = tests[4], k = `key=${last.adminKey}`;
  const rep = await (await fetch(`${BASE}/api/tests/${last.id}/audience?${k}`)).json();
  assert.strictEqual(rep.total, 7);
  assert.ok(rep.mix.hitmaker >= 1 && rep.mix.maverick >= 1, JSON.stringify(rep.mix));
  assert.strictEqual(rep.voices[0].archetype, 'hitmaker');
  assert.strictEqual(rep.forecast.winner, 0);
  assert.strictEqual((await fetch(`${BASE}/api/tests/${last.id}/audience`)).status, 404, 'needs the key');
  const nosy = await signup('listener', 'Nosy Listener');
  assert.strictEqual((await as(nosy.cookie, `/api/tests/${last.id}/audience?${k}`)).status, 403, 'fans never, even with the key');
  const res = await (await fetch(`${BASE}/api/tests/${last.id}/results?${k}&who=hitmaker`)).json();
  assert.strictEqual(res.lens.who, 'hitmaker'); assert.strictEqual(res.totalVotes, rep.mix.hitmaker);
  const st = await (await fetch(`${BASE}/api/tests/${last.id}/stats?${k}&who=maverick`)).json();
  assert.strictEqual(st.lens.n, rep.mix.maverick);
  const plain = await (await fetch(`${BASE}/api/tests/${last.id}/results?${k}&who=boss`)).json();
  assert.strictEqual(plain.lens, null); assert.strictEqual(plain.totalVotes, 7);
});

// ---------- HypeMap AI: stored conversations, one live plan per conversation ----------
async function say(cookie, body) {
  const r = await as(cookie, '/api/assistant/chat', 'POST', body);
  if (r.status !== 200) return { status: r.status };
  const events = (await r.text()).trim().split('\n').map(l => JSON.parse(l));
  return { status: 200, events, conversation: events.find(e => e.t === 'conversation'), plan: (events.find(e => e.t === 'plan') || {}).plan,
    replaced: (events.find(e => e.t === 'replaced') || {}).ids || [], text: events.filter(e => e.t === 'delta').map(e => e.text).join('') };
}
const planText = (intro, actions) => `${intro}\n\n\`\`\`plan\n${JSON.stringify({ summary: 's', actions })}\n\`\`\``;

test('chat history: stored per artist, a new plan replaces the draft before it, retry, other artists locked out', async () => {
  const art = await signup('artist', 'History Artist'), other = await signup('artist', 'Someone Else');
  mockChat = planText('Two versions?', [{ type: 'create_preview', title: 'Luna', versions: 2, labels: ['Original', 'Radio edit'] }]);
  const a = await say(art.cookie, { message: 'test "Luna" with my versions' });
  assert.ok(a.conversation && a.conversation.id); assert.ok(a.plan);
  const id = a.conversation.id;
  // the artist adds a third version: the model sends the whole plan again, the first draft can't be applied any more
  mockChat = planText('Three it is.', [{ type: 'create_preview', title: 'Luna', versions: 2, labels: ['Original', 'Radio edit', 'Acoustic'] }]);
  const b = await say(art.cookie, { conversationId: id, message: 'add the acoustic one too' });
  assert.deepStrictEqual(b.replaced, [a.plan.id]);
  assert.strictEqual(b.plan.actions[0].versions, 3, 'versions follow the names'); assert.deepStrictEqual(b.plan.actions[0].labels, ['Original', 'Radio edit', 'Acoustic']);
  assert.ok(mockLast.messages.some(m => m.role === 'assistant' && m.content.includes('not applied yet')), 'the model knows the earlier plan and its status');
  assert.strictEqual((await as(art.cookie, `/api/assistant/plans/${a.plan.id}/apply`, 'POST', {})).status, 409, 'the replaced draft is dead');
  assert.strictEqual((await as(art.cookie, `/api/assistant/plans/${b.plan.id}/apply`, 'POST', {})).status, 200);
  const mine = await (await as(art.cookie, '/api/me/previews')).json();
  assert.strictEqual(mine.filter(p => p.title === 'Luna').length, 1, 'one preview, not two');
  // stored: list + open, with each plan as it is now
  const list = await (await as(art.cookie, '/api/assistant/conversations')).json();
  assert.strictEqual(list[0].id, id); assert.strictEqual(list[0].messages, 4);
  const c = await (await as(art.cookie, `/api/assistant/conversations/${id}`)).json();
  assert.deepStrictEqual(c.messages.map(m => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.strictEqual(c.messages[1].plan.status, 'replaced'); assert.strictEqual(c.messages[3].plan.status, 'applied');
  assert.strictEqual(c.messages[3].content, 'Three it is.', 'stored without the plan JSON');
  // try again: the last answer is replaced, not added
  mockChat = 'Another answer';
  const r = await say(art.cookie, { conversationId: id, retry: true });
  assert.strictEqual(r.text, 'Another answer');
  assert.strictEqual((await (await as(art.cookie, `/api/assistant/conversations/${id}`)).json()).messages.length, 4);
  // someone else's conversation does not exist for them
  assert.strictEqual((await as(other.cookie, `/api/assistant/conversations/${id}`)).status, 404);
  assert.strictEqual((await say(other.cookie, { conversationId: id, message: 'hi' })).status, 404);
  assert.strictEqual((await as(other.cookie, `/api/assistant/conversations/${id}`, 'DELETE')).status, 404);
  assert.deepStrictEqual(await (await as(other.cookie, '/api/assistant/conversations')).json(), []);
  assert.strictEqual((await as(art.cookie, `/api/assistant/conversations/${id}`, 'DELETE')).status, 200);
  assert.strictEqual((await as(art.cookie, `/api/assistant/conversations/${id}`)).status, 404);
  const fan = await signup('listener', 'Nosy Fan');
  assert.strictEqual((await as(fan.cookie, '/api/assistant/conversations')).status, 403);
});

test('plans: nothing is created while the title is missing; more than 3 versions is capped with a warning', async () => {
  const art = await signup('artist', 'Plan Checker');
  mockChat = planText('Which title?', [{ type: 'create_preview', title: '', versions: 3 }, { type: 'create_reward', title: 'Free ticket', cost: 100, stock: 5 }]);
  const a = await say(art.cookie, { message: 'set up a test with 3 versions and some tickets' });
  assert.ok(a.plan.problems.length);
  const ap = await as(art.cookie, `/api/assistant/plans/${a.plan.id}/apply`, 'POST', {});
  assert.strictEqual(ap.status, 400); assert.ok((await ap.json()).error.includes('title'));
  assert.strictEqual((await (await as(art.cookie, '/api/me/previews')).json()).length, 0);
  assert.strictEqual((await (await as(art.cookie, '/api/me/rewards')).json()).length, 0, 'not even the ticket: all or nothing');
  mockChat = planText('Done.', [{ type: 'create_preview', title: 'Big One', versions: 5, labels: ['A', 'B', 'C', 'D', 'E'] }]);
  const b = await say(art.cookie, { conversationId: a.conversation.id, message: 'call it "Big One", 5 versions' });
  assert.strictEqual(b.plan.actions[0].versions, 3); assert.strictEqual(b.plan.actions[0].askedVersions, 5); assert.ok(b.plan.warnings.length);
});

test('statistics are the artist\'s: fans never see them, not with the key, not for shows', async () => {
  const fan = await signup('listener', 'Curious Fan');
  // a preview made without an account still opens with its key, but not for a fan account
  const t = await newTest();
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}/results?key=${t.adminKey}`)).status, 200);
  assert.strictEqual((await as(fan.cookie, `/api/tests/${t.id}/results?key=${t.adminKey}`)).status, 403);
  // a show with an owner: only that artist
  const art = await signup('artist', 'Stats Owner');
  const c = await (await as(art.cookie, '/api/concerts', 'POST', { artist: 'Stats Owner', venue: 'Club', setlist: 'One\nTwo' })).json();
  assert.strictEqual((await as(art.cookie, `/api/concerts/${c.id}/results`)).status, 200);
  assert.strictEqual((await fetch(`${BASE}/api/concerts/${c.id}/results?key=${c.adminKey}`)).status, 401);
  assert.strictEqual((await as(fan.cookie, `/api/concerts/${c.id}/results?key=${c.adminKey}`)).status, 403);
  assert.ok(!('reviews' in (await (await fetch(`${BASE}/api/concerts/${c.id}`)).json())), 'no review count on the fan page');
});
