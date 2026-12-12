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
    { env: { ...process.env, PORT: String(PORT), DATA_DIR, MAX_TEST_MB: '1' }, stdio: 'ignore' });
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

test('listeners: followers by name, others only counted, owner or key only', async () => {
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
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}/listeners?key=${t.adminKey}`)).status, 200);
  assert.strictEqual((await as(fol.cookie, `/api/tests/${t.id}/listeners`)).status, 404);
  assert.strictEqual((await fetch(`${BASE}/api/tests/${t.id}/listeners`)).status, 404);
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
  assert.strictEqual((await as(fan.cookie, `/api/tests/${t.id}/results`)).status, 404);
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
  const send = (fanId, body) => post(`/api/tests/${t.id}/sessions`, { fanId, events: [], reached: {}, ...body });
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
  assert.ok(Array.isArray(rv.crowdRanking));
  // anonymous fans: still one per fanId, a different fanId may vote
  assert.strictEqual((await post(`/api/tests/${t.id}/sessions`, { fanId: 'anon-fan-0003', ranking: [1, 0, 2] })).status, 201);
  assert.strictEqual((await post(`/api/tests/${t.id}/sessions`, { fanId: 'anon-fan-0003', ranking: [1, 0, 2] })).status, 409);
  assert.strictEqual((await post(`/api/tests/${t.id}/sessions`, { fanId: 'anon-fan-0004', favorite: 2 })).status, 201);
});

// ---------- #30 reveal + show code ----------
test('reveal tells a returning fan their fan number', async () => {
  const t = await newTest();
  await post(`/api/tests/${t.id}/sessions`, { fanId: 'reveal-first-01', favorite: 0 });
  await post(`/api/tests/${t.id}/sessions`, { fanId: 'reveal-second-02', favorite: 1 });
  const rv = await (await fetch(`${BASE}/api/tests/${t.id}/reveal?fan=reveal-second-02`)).json();
  assert.strictEqual(rv.fanNumber, 2);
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
