/* public/rewards-fan-api.js - the fan's side of the rewards API (issue #37 bundle): points, claiming, tickets.
 * The artist's side (studio, /check) is public/rewards-api.js (window.Rewards). This file does not touch it:
 * it defines window.HMRewardsAPI and keeps its mock data under its own storage key.
 * Contract: docs/rewards-spec.md. What is used from it:
 *   GET  /api/me/points              -> {balance, today, dailyCap, history: [entry], next}      (401: not logged in)
 *   GET  /api/rewards                -> [{id, title, description, cost, left, artistId, artistName, concert, expiresAt}]
 *   POST /api/rewards/:id/claim      -> 201 {voucher, qr, balance} | 402 not enough points | 410 out of stock or expired | 409 already has one
 *   GET  /api/me/vouchers            -> [{code, status, reward, issuedAt, redeemedAt, qr}]
 *   POST /api/vouchers/:code/cancel  -> points refunded. The spec does not define the reply, so the reply is not read.
 *   points: {earned, reason, balance}   on the answers of POST /api/tests/:id/sessions and of the concert review
 *
 * Mock: while this server has no rewards routes (GET /api/rewards answers 404, the same test public/rewards-api.js
 * uses), the requests are answered in this file, so the pages can be built and shown. As soon as the server
 * answers, the real API is used and the mock data is never touched. The functions at the bottom are the same
 * either way: they send a request and read {status, data}.
 * Safety: the mock only ever runs on localhost and private network addresses. On a public address the real
 * server is always used, so a deployed site can never show made-up points or tickets.
 * Places that know about the mock: this file, and the ?rwmock= words in the address (README).
 *
 * Not used from the spec: `next` of /api/me/points. The fan pages count toward the cheapest reward of
 * GET /api/rewards, as the spec's Pages table says.
 * Who is logged in comes from HM.ready (nav.js) or, on pages without nav.js, from GET /api/me -> {user}.
 * The session is a cookie (nav.js sends credentials: 'same-origin'; so does this file).
 */
(() => {
  'use strict';

  // true:  the mock may stand in while the server has no rewards routes (see "Mock" above).
  // false: always the real server. This is the only line to change.
  const USE_MOCK = false; // the server has the rewards routes (#42, #61): always the real API
  const DEV_HOST = /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]$)/.test(location.hostname);
  const MOCK_ALLOWED = USE_MOCK && DEV_HOST;

  function failure(reason, message) {
    const err = new Error(message);
    err.reason = reason;   // an error WITHOUT a reason means "could not reach the server": the fan is offered a retry
    return err;
  }

  // ---------------------------------------- real transport ----------------------------------------
  function realRequest(method, path) {
    return fetch(path, { method, credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then((res) => res.text().then((text) => {
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { /* not JSON: leave data empty */ }
        return { status: res.status, data };
      }));
  }

  // ---------------------------------------- mock transport ----------------------------------------
  // Answers the routes above with the statuses and objects of the spec. State lives in sessionStorage:
  // it survives moving between pages in one tab and starts fresh in a new tab.
  // While the mock is on, every visitor is fan@demo.hm, whoever is really logged in.
  const KEY = 'hm_rw_mock_v2';
  const CAP = 60;
  const DAY = 86400000;

  function seed() {
    const now = Date.now();
    const at = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();
    const day = (daysAhead) => new Date(now + daysAhead * DAY).toISOString().slice(0, 10);
    const full = '20 of 20: quality 100%';
    const entries = [];
    const add = (daysAgo, kind, ref, pts, note) => entries.push({ id: 'p' + (entries.length + 1), at: at(daysAgo), kind, ref, points: pts, note });
    add(12, 'track', 'tst1', 20, full); add(12, 'track', 'tst2', 20, full); add(11, 'concert', 'c1', 20, full);
    add(11, 'track', 'tst3', 20, full); add(10, 'track', 'tst4', 20, full);
    add(9, 'claim', 'K7M2QX9P', -100, 'Demo Artist @ Small Room');
    add(7, 'track', 'tst5', 20, full); add(7, 'track', 'tst6', 14, '14 of 20: quality 70%'); add(6, 'concert', 'c2', 20, full);
    add(5, 'claim', 'W4T8HB3N', -40, 'Demo Artist @ Rooftop Stage');
    add(4, 'refund', 'W4T8HB3N', 40, 'Demo Artist @ Rooftop Stage');
    add(3, 'track', 'tst7', 20, full); add(2, 'track', 'tst8', 11, '11 of 20: quality 55%');   // balance: 85
    const reward = (id, venue, cost, stock, claimed, daysAhead, active) => ({
      id, ownerId: 'u_artist', concertId: 'c_' + id, title: 'Free ticket', description: 'One free entry at the door.', cost, stock, claimed,
      expiresAt: null, createdAt: at(14), active, artistName: 'Demo Artist', concert: { venue, date: typeof daysAhead === 'string' ? daysAhead : day(daysAhead) }
    });
    return {
      user: { id: 'u_fan', email: 'fan@demo.hm' },
      scenario: 'normal',   // normal | limit | own | quality
      failNext: 0,
      delay: 250,
      entries,
      rewards: {
        r_control: reward('r_control', 'Control Club', 100, 20, 3, 'Sat 20 Dec', true),
        r_summer: reward('r_summer', 'Summer Stage', 250, 10, 0, 40, true),
        r_small: reward('r_small', 'Small Room', 100, 30, 30, -8, false),
        r_roof: reward('r_roof', 'Rooftop Stage', 40, 15, 4, -3, false)
      },
      vouchers: {
        K7M2QX9P: { code: 'K7M2QX9P', rewardId: 'r_small', userId: 'u_fan', status: 'redeemed', issuedAt: at(9), redeemedAt: at(8) },
        W4T8HB3N: { code: 'W4T8HB3N', rewardId: 'r_roof', userId: 'u_fan', status: 'cancelled', issuedAt: at(5), redeemedAt: null }
      }
    };
  }

  let memory = null;   // used only when sessionStorage is unavailable
  function load() {
    if (memory) return memory;
    try {
      const raw = sessionStorage.getItem(KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* blocked or corrupt: start from the seed */ }
    return seed();
  }
  function store(state) {
    try { sessionStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { memory = state; }
  }

  const balanceOf = (s) => s.entries.reduce((sum, e) => sum + e.points, 0);
  const todayOf = (s) => {
    const utcDay = new Date().toISOString().slice(0, 10);
    return s.entries.filter((e) => (e.kind === 'track' || e.kind === 'concert') && String(e.at).slice(0, 10) === utcDay).reduce((sum, e) => sum + e.points, 0);
  };
  const leftOf = (r) => r.stock - r.claimed;
  const listed = (r) => r.active && leftOf(r) > 0 && !(r.expiresAt && new Date(r.expiresAt).getTime() <= Date.now());
  const publicReward = (r) => ({ id: r.id, title: r.title, description: r.description, cost: r.cost, left: leftOf(r), artistId: r.ownerId, artistName: r.artistName, concert: r.concert, expiresAt: r.expiresAt });
  const qrOf = (code) => '/qr.svg?data=' + encodeURIComponent(location.origin + '/check?code=' + code);
  const log = (s, kind, ref, pts, note) => s.entries.push({ id: 'p' + (s.entries.length + 1), at: new Date().toISOString(), kind, ref, points: pts, note });

  function newCode(s) {
    const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    let code;
    do { code = Array.from({ length: 8 }, () => abc[Math.floor(Math.random() * abc.length)]).join(''); } while (s.vouchers[code]);
    return code;
  }

  function route(s, method, path) {
    const url = path.split('?')[0];
    let m;
    if (method === 'GET' && url === '/api/rewards') {
      return { status: 200, data: Object.values(s.rewards).filter(listed).map(publicReward) };
    }
    if (!s.user) return { status: 401, data: null };
    if (method === 'GET' && url === '/api/me/points') {
      const balance = balanceOf(s);
      const cheapest = Object.values(s.rewards).filter(listed).sort((a, b) => a.cost - b.cost)[0];
      return { status: 200, data: {
        balance, today: todayOf(s), dailyCap: CAP, history: s.entries.slice(),
        next: cheapest ? { reward: publicReward(cheapest), missing: Math.max(0, cheapest.cost - balance) } : null
      } };
    }
    if (method === 'GET' && url === '/api/me/vouchers') {
      return { status: 200, data: Object.values(s.vouchers).filter((v) => v.userId === s.user.id).map((v) => ({
        code: v.code, status: v.status, reward: publicReward(s.rewards[v.rewardId]), issuedAt: v.issuedAt, redeemedAt: v.redeemedAt, qr: qrOf(v.code)
      })) };
    }
    if (method === 'POST' && (m = /^\/api\/rewards\/([^/]+)\/claim$/.exec(url))) {
      const reward = s.rewards[decodeURIComponent(m[1])];
      if (!reward) return { status: 404, data: null };
      if (!listed(reward)) return { status: 410, data: null };
      if (Object.values(s.vouchers).some((v) => v.userId === s.user.id && v.rewardId === reward.id && v.status !== 'cancelled')) return { status: 409, data: null };
      if (balanceOf(s) < reward.cost) return { status: 402, data: null };
      const voucher = { code: newCode(s), rewardId: reward.id, userId: s.user.id, status: 'issued', issuedAt: new Date().toISOString(), redeemedAt: null };
      s.vouchers[voucher.code] = voucher;
      reward.claimed += 1;
      log(s, 'claim', voucher.code, -reward.cost, reward.artistName + ' @ ' + reward.concert.venue);
      return { status: 201, data: { voucher, qr: qrOf(voucher.code), balance: balanceOf(s) } };
    }
    if (method === 'POST' && (m = /^\/api\/vouchers\/([^/]+)\/cancel$/.exec(url))) {
      const voucher = s.vouchers[decodeURIComponent(m[1])];
      if (!voucher || voucher.userId !== s.user.id) return { status: 404, data: null };
      if (voucher.status !== 'issued') return { status: 409, data: null };
      const reward = s.rewards[voucher.rewardId];
      voucher.status = 'cancelled';
      reward.claimed -= 1;
      log(s, 'refund', voucher.code, reward.cost, reward.artistName + ' @ ' + reward.concert.venue);
      return { status: 200, data: { ok: true } };
    }
    return { status: 404, data: null };
  }

  // The `points` object a review answer carries. 20 = a complete track test (10 + 5 + 5) or concert review (15 + 5).
  function review(s, kind) {
    if (!s.user) return null;
    let earned = 20;
    let reason = '20 of 20: quality 100%';
    if (s.scenario === 'own') { earned = 0; reason = kind === 'concert' ? 'your own show' : 'your own track'; }
    if (s.scenario === 'quality') { earned = 14; reason = '14 of 20: quality 70%'; }
    const room = s.scenario === 'limit' ? 0 : Math.max(0, CAP - todayOf(s));
    if (earned > room) { earned = room; reason = 'daily limit reached'; }
    if (earned > 0) log(s, kind === 'concert' ? 'concert' : 'track', 'mock', earned, reason);
    return { earned, reason, balance: balanceOf(s) };
  }

  // Runs one mock call: waits like a network would, then answers. The result is a copy, as JSON from a server would be.
  function mockCall(work) {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        const s = load();
        if (s.failNext > 0) {
          s.failNext--;
          store(s);
          reject(new TypeError('Failed to fetch (mock)'));
          return;
        }
        const result = work(s);
        store(s);
        resolve(JSON.parse(JSON.stringify(result)));
      }, load().delay);
    });
  }
  const mockRequest = (method, path) => mockCall((s) => route(s, method, path));

  const mock = {
    request: mockRequest,
    review: (kind) => mockCall((s) => review(s, kind)),
    get: () => JSON.parse(JSON.stringify(load())),
    // set({ balance: 300 }) replaces the history with one entry; any other key replaces that part of the state.
    set(patch) {
      const s = patch.reset ? seed() : load();
      if (patch.reset) memory = null;
      Object.keys(patch).forEach((key) => {
        if (key === 'reset') return;
        if (key === 'balance') s.entries = [{ id: 'p1', at: new Date(Date.now() - 2 * DAY).toISOString(), kind: 'track', ref: 'mock', points: patch.balance, note: 'from earlier days' }];
        else s[key] = patch[key];
      });
      store(s);
    }
  };

  if (MOCK_ALLOWED) {
    // ?rwmock=<word>[,<word>] on any page that loads this file. The words are listed in README.
    (new URLSearchParams(location.search).get('rwmock') || '').split(',').forEach((word) => {
      if (word === 'reset') mock.set({ reset: true });
      else if (word === 'guest') mock.set({ user: null });
      else if (word === 'fan') mock.set({ user: { id: 'u_fan', email: 'fan@demo.hm' } });
      else if (['normal', 'limit', 'own', 'quality'].includes(word)) mock.set({ scenario: word });
      else if (word === 'fail') mock.set({ failNext: 1 });
      else if (word === 'slow') mock.set({ delay: 2000 });
    });
  }

  // ---------------------------------------- the API the pages use ----------------------------------------
  // Resolves to true when the mock is answering. Asked once per page load.
  let mockMode = null;
  function usingMock() {
    if (!MOCK_ALLOWED) return Promise.resolve(false);
    if (!mockMode) mockMode = realRequest('GET', '/api/rewards').then((r) => r.status === 404, () => false);
    return mockMode;
  }
  const request = (method, path) => usingMock().then((on) => (on ? mockRequest : realRequest)(method, path));
  const ok = (r) => r.status >= 200 && r.status < 300;

  // r: {status, data}. A refusal the spec names gets its own wording; any other 4xx shows what the server said.
  function refused(r, messages) {
    const said = r.data && typeof r.data.error === 'string' ? r.data.error : '';
    if (r.status === 401) return failure('logged_out', 'Log in to use your points.');
    if (messages[r.status]) return failure('refused', messages[r.status]);
    if (r.status >= 400 && r.status < 500) return failure('refused', said || 'That did not work.');
    return new Error('Server error ' + r.status);   // 5xx: worth a retry
  }

  // -> {balance, today, dailyCap, history, next}, or null when this visitor has no points account (not logged in).
  function points() {
    return request('GET', '/api/me/points').then((r) => {
      if (r.status === 401) return null;
      if (r.status === 403) throw failure('not_listener', 'Points are for listener accounts.');
      if (r.status === 404) throw failure('unavailable', 'Rewards are not available on this server yet.');
      if (!ok(r) || !r.data || typeof r.data.balance !== 'number') throw new Error('Unexpected answer ' + r.status);
      return r.data;
    });
  }

  // Who is looking at the page. Resolves to the user object, to null when logged out, or to undefined when
  // that is not known (the server's answer to the points request decides then).
  //   1. HM.ready, when the page loads the shared account script (nav.js);
  //   2. otherwise GET /api/me -> {user}, the same call nav.js makes (listen.html does not load nav.js).
  // The real session is asked even while the mock is answering, so a logged-out fan is never shown mock points.
  let who = null;
  function hmUser() {
    if (who) return who;
    const ready = window.HM && window.HM.ready;
    if (ready && typeof ready.then === 'function') {
      who = ready.then((user) => user || null, () => undefined);
    } else {
      who = realRequest('GET', '/api/me').then((r) => {
        if (r.status === 404) return undefined;                       // a server without accounts
        if (r.status >= 200 && r.status < 300) return (r.data && r.data.user) || null;
        return r.status === 401 ? null : undefined;
      }, () => undefined);
    }
    return who;
  }
  const isArtist = (user) => !!user && user.role === 'artist';

  // -> { loggedIn, listener, points }. Logged-out visitors and artists cost no request when HM.ready is on the page.
  function account() {
    const none = { loggedIn: false, listener: false, points: null };
    const artist = { loggedIn: true, listener: false, points: null };
    return hmUser().then((user) => {
      if (user === null) return none;
      if (isArtist(user)) return artist;
      return points().then((p) => (p ? { loggedIn: true, listener: true, points: p } : none),
        (err) => { if (err.reason === 'not_listener') return artist; throw err; });
    });
  }

  // An ISO date or time ("2026-12-20", "2026-12-20T21:30:00Z") or a time in milliseconds -> "20 Dec 2026" in the
  // reader's language. Any other text ("Sat 20 Dec") is shown as it came: guessing a year would be worse.
  function dateText(value) {
    if (value == null || value === '') return '';
    const iso = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value);
    if (!iso && typeof value !== 'number') return String(value);
    const date = new Date(value);
    if (isNaN(date)) return String(value);
    const options = { day: 'numeric', month: 'short', year: 'numeric' };
    if (iso && value.length === 10) options.timeZone = 'UTC';   // a plain date must not slip a day in western time zones
    return date.toLocaleDateString(undefined, options);
  }

  // What the pages show for a reward: {id, cost, left, name, meta, show, description}. show: it is a ticket for a concert.
  // name is "Demo Artist @ Control Club" for a show, otherwise the reward's own title.
  function toReward(r) {
    const venue = r.concert && r.concert.venue;
    const name = venue ? (r.artistName ? r.artistName + ' @ ' + venue : String(venue)) : String(r.title || 'Reward');
    const meta = [];
    if (r.title && String(r.title).toLowerCase() !== name.toLowerCase()) meta.push(String(r.title));
    if (r.concert && r.concert.date) meta.push(dateText(r.concert.date));
    return { id: r.id, cost: Number(r.cost), left: r.left, name, meta, show: !!venue, description: r.description ? String(r.description) : '' };
  }

  // What the pages show for a ticket: {code, status, rewardId, name, meta, qr, issuedAt}.
  // The spec leaves two things open, so both readings are accepted:
  //   - `reward` on a voucher may be the reward object or just its title;
  //   - `qr` may be missing on a list item. It is then built the way the spec says the QR is encoded.
  function toTicket(v, reward) {
    const full = v.reward && typeof v.reward === 'object' ? toReward(v.reward) : reward || null;
    const code = String(v.code);
    return {
      code,
      status: v.status,
      rewardId: v.rewardId || (full && full.id) || null,
      name: full ? full.name : (typeof v.reward === 'string' ? v.reward : 'Ticket'),
      meta: full ? full.meta : [],
      // only a QR the server sends; tickets are a guest list since #61 (no /check door scanner), so usually none
      qr: typeof v.qr === 'string' && v.qr.indexOf('/qr.svg?') === 0 ? v.qr : null,
      issuedAt: v.issuedAt || null
    };
  }

  function rewards() {
    return request('GET', '/api/rewards').then((r) => {
      if (!ok(r) || !Array.isArray(r.data)) throw new Error('Unexpected answer ' + r.status);
      return r.data.map(toReward).filter((x) => x.id != null && isFinite(x.cost));
    });
  }

  function vouchers() {
    return request('GET', '/api/me/vouchers').then((r) => {
      if (!ok(r) || !Array.isArray(r.data)) throw refused(r, {});
      return r.data.map((v) => toTicket(v, null));
    });
  }

  // reward: an item from rewards(). -> { balance, ticket }
  function claim(reward) {
    return request('POST', '/api/rewards/' + encodeURIComponent(reward.id) + '/claim').then((r) => {
      if (ok(r) && r.data && r.data.voucher) {
        return { balance: r.data.balance, ticket: toTicket(Object.assign({}, r.data.voucher, { qr: r.data.qr }), reward) };
      }
      throw refused(r, {
        402: 'Not enough points yet.',
        409: 'You already have a ticket for this.',
        410: 'This reward is no longer available: out of stock or expired.'
      });
    });
  }

  function cancel(code) {
    return request('POST', '/api/vouchers/' + encodeURIComponent(code) + '/cancel').then((r) => {
      if (ok(r)) return true;
      throw refused(r, { 404: 'This ticket was not found.', 409: 'This ticket can no longer be given back.' });
    });
  }

  // -> the `points` object of a review answer: {earned, reason, balance}. null for an anonymous fan, or when
  //    the server has no rewards yet.
  // response: the parsed answer of POST /api/tests/:id/sessions or of the concert review.
  // While the mock is answering, this is made up too (kind: 'track' | 'concert'), so mock and real numbers never mix.
  function pointsFromReview(response, kind) {
    return usingMock().then((on) => {
      if (on) return hmUser().then((user) => (user === null || isArtist(user) ? null : mock.review(kind)));
      const p = response && response.points;
      return p && typeof p.earned === 'number' && typeof p.balance === 'number' ? p : null;
    });
  }

  window.HMRewardsAPI = Object.assign({ usingMock, account, points, rewards, vouchers, claim, cancel, pointsFromReview, dateText }, MOCK_ALLOWED ? { mock } : null);
})();
