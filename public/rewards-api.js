// Rewards client for the artist pages (studio, concert dashboard). Contract: docs/rewards-spec.md.
(() => {
  async function http(method, path, body) {
    const r = await fetch(path, { method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    let data = null; try { data = await r.json(); } catch {}
    return { ok: r.ok, status: r.status, data: data ?? {} };
  }
  const id = x => encodeURIComponent(x);
  window.Rewards = {
    myConcerts: () => http('GET', '/api/me/concerts'),
    myRewards: () => http('GET', '/api/me/rewards'),
    create: (_me, b) => http('POST', '/api/rewards', b),
    patch: (_me, rid, b) => http('PATCH', `/api/rewards/${id(rid)}`, b),
    fans: () => http('GET', '/api/me/fans'),
    give: (rid, userId) => http('POST', `/api/rewards/${id(rid)}/give`, { userId }),
    revoke: code => http('POST', `/api/vouchers/${id(code)}/revoke`),
    redeem: (_me, code) => http('POST', `/api/vouchers/${id(code)}/redeem`),
    // a scanned QR (".../check?code=ABCD2345") or a typed code → the code
    parse(raw) { const s = String(raw || '').trim(); const m = /[?&]code=([A-Za-z0-9-]+)/.exec(s); return (m ? m[1] : s).replace(/[^A-Za-z0-9]/g, '').toUpperCase(); },
    detect: async () => 'api', demo: false,
  };
})();
