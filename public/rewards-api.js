// Rewards client for the artist pages (studio, /check, concert dashboard). Contract: docs/rewards-spec.md.
// Until the rewards backend (#36) is merged its routes answer 404: then window.Rewards uses demo data kept in
// this browser, so the pages work and can be shown. Once the API answers, the demo data is never used.
(() => {
  const KEY = 'hm_rewards_demo';
  const ALPH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let mode = null; // 'api' | 'demo'

  async function http(method, path, body) {
    const r = await fetch(path, { method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    let data = null; try { data = await r.json(); } catch {}
    return { ok: r.ok, status: r.status, data: data ?? {} };
  }

  // the list of rewards is public; if that route doesn't exist yet, the backend isn't there
  async function detect() {
    if (mode) return mode;
    try { mode = (await http('GET', '/api/rewards')).status === 404 ? 'demo' : 'api'; } catch { mode = 'demo'; }
    return mode;
  }

  // ---------- demo data (same shapes as the spec) ----------
  const code = () => Array.from({ length: 8 }, () => ALPH[Math.floor(Math.random() * ALPH.length)]).join('');
  const ago = m => Date.now() - m * 60000;
  function load() { try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.v === 1) return s; } catch {} return null; }
  function store(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }
  function seed(me) {
    const concerts = [{ id: 'demo-show', artist: me ? me.name : 'Demo Artist', venue: 'Control Club, București', date: 'Sat 20 Dec', reviews: 34, dashboardUrl: null }];
    const vouchers = [
      { code: 'K7MQ2XPA', userName: 'Demo Fan', status: 'redeemed', issuedAt: ago(300), redeemedAt: ago(20) },
      { code: 'R4HT9WZC', userName: 'Ioana P.', status: 'issued', issuedAt: ago(140), redeemedAt: null },
      { code: 'B8NV3LDE', userName: 'Andrei M.', status: 'issued', issuedAt: ago(35), redeemedAt: null },
    ];
    return { v: 1, concerts, rewards: [{ id: 'demo-reward', concertId: 'demo-show', title: 'Free ticket', description: 'For the fans who review the most.',
      cost: 100, stock: 10, active: true, expiresAt: null, createdAt: ago(600), vouchers }] };
  }
  function state(me) { let s = load(); if (!s) { s = seed(me); store(s); } return s; }
  const shape = (s, r) => {
    const c = s.concerts.find(x => x.id === r.concertId) || null;
    const claimed = r.vouchers.filter(v => v.status !== 'cancelled').length, redeemed = r.vouchers.filter(v => v.status === 'redeemed').length;
    return { id: r.id, title: r.title, description: r.description, cost: r.cost, stock: r.stock, active: r.active, expiresAt: r.expiresAt,
      concert: c && { id: c.id, venue: c.venue, date: c.date }, claimed, redeemed, left: Math.max(0, r.stock - claimed),
      vouchers: r.vouchers.map(v => ({ ...v })) };
  };

  const demo = {
    myConcerts: me => ({ ok: true, data: state(me).concerts }),
    myRewards: me => { const s = state(me); return { ok: true, data: s.rewards.map(r => shape(s, r)) }; },
    create: (me, b) => {
      const s = state(me);
      const r = { id: `demo-${code().toLowerCase()}`, concertId: b.concertId || null, title: b.title, description: b.description || '',
        cost: b.cost, stock: b.stock, active: true, expiresAt: b.expiresAt || null, createdAt: Date.now(), vouchers: [] };
      if (b.concertId && !s.concerts.some(c => c.id === b.concertId)) s.concerts.push({ id: b.concertId, artist: me ? me.name : '', venue: 'This show', date: '', reviews: 0 });
      s.rewards.unshift(r); store(s); return { ok: true, status: 201, data: shape(s, r) };
    },
    patch: (me, id, b) => {
      const s = state(me), r = s.rewards.find(x => x.id === id); if (!r) return { ok: false, status: 404, data: { error: 'Not found' } };
      Object.assign(r, b); store(s); return { ok: true, data: shape(s, r) };
    },
    redeem: (me, c) => {
      const s = state(me);
      for (const r of s.rewards) {
        const v = r.vouchers.find(x => x.code === c); if (!v) continue;
        if (v.status === 'redeemed') return { ok: false, status: 409, data: { error: 'Already used', voucher: v, listenerName: v.userName } };
        if (v.status === 'cancelled') return { ok: false, status: 409, data: { error: 'This ticket was given back', voucher: v, listenerName: v.userName } };
        v.status = 'redeemed'; v.redeemedAt = Date.now(); store(s);
        return { ok: true, data: { ok: true, voucher: { ...v }, listenerName: v.userName, reward: shape(s, r) } };
      }
      return { ok: false, status: 404, data: { error: 'Not a ticket for your shows' } };
    },
  };

  window.Rewards = {
    detect, get demo() { return mode === 'demo'; },
    reset() { try { localStorage.removeItem(KEY); } catch {} },
    async myConcerts(me) { return (await detect()) === 'demo' ? demo.myConcerts(me) : http('GET', '/api/me/concerts'); },
    async myRewards(me) { return (await detect()) === 'demo' ? demo.myRewards(me) : http('GET', '/api/me/rewards'); },
    async create(me, b) { return (await detect()) === 'demo' ? demo.create(me, b) : http('POST', '/api/rewards', b); },
    async patch(me, id, b) { return (await detect()) === 'demo' ? demo.patch(me, id, b) : http('PATCH', `/api/rewards/${encodeURIComponent(id)}`, b); },
    async redeem(me, c) { return (await detect()) === 'demo' ? demo.redeem(me, c) : http('POST', `/api/vouchers/${encodeURIComponent(c)}/redeem`); },
    // a code from a scanned QR (".../check?code=ABCD2345") or typed by hand
    parse(text) {
      const t = String(text || '').trim();
      try { const u = new URL(t); const c = u.searchParams.get('code'); if (c) return c.toUpperCase().replace(/[^A-Z0-9]/g, ''); } catch {}
      return t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    },
  };
})();
