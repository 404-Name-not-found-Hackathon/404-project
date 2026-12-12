// Top nav + small helpers shared by the account pages (login, signup, feed, artist profile).
// window.HM.ready resolves to the logged-in user, or null.
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function api(path, opts = {}) {
    const r = await fetch(path, { credentials: 'same-origin', ...opts,
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined });
    let data = null; try { data = await r.json(); } catch {}
    return { ok: r.ok, status: r.status, data: data || {} };
  }
  function toast(msg) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2500);
  }
  const here = location.pathname;
  const meAv = (me, href) => window.HMAvatar ? `<a class="nav-me" href="${href}" title="Your profile photo" aria-label="Your profile photo">${HMAvatar.html(me, 'sm')}</a>` : '';
  function render(me) {
    const nav = document.getElementById('topnav'); if (!nav) return;
    const link = (href, label, extra = '') => `<a href="${href}"${here === href || here.startsWith(href + '/') ? ' aria-current="page"' : ''} ${extra}>${label}</a>`;
    const next = encodeURIComponent(location.pathname + location.search);
    const right = !me
      ? `${link(`/login?next=${next}`, 'Log in')}<a class="nav-cta" href="/signup?next=${next}">Sign up</a>`
      : me.role === 'artist'
        ? `${link('/studio', 'Studio')}${link(`/a/${me.id}`, 'My profile')}<button type="button" class="nav-out ghost" id="navOut">Log out</button>${meAv(me, '/studio#profile')}`
        : `${link('/feed', 'Feed')}<button type="button" class="nav-out ghost" id="navOut">Log out</button>${meAv(me, '/feed#me')}`;
    nav.innerHTML = `<a class="nav-brand" href="${me ? (me.role === 'artist' ? '/studio' : '/feed') : '/'}"><span class="dot"></span>HYPEMAP</a><div class="nav-links">${right}</div>`;
    { const feedLink = me && me.role !== 'artist' && nav.querySelector('.nav-links a[href="/feed"]'); if (feedLink) feedLink.insertAdjacentHTML('afterend', link('/rewards', 'Rewards', 'data-rw-badge')); } // REWARDS(#37): Rewards link + balance badge, listeners only
    const out = document.getElementById('navOut');
    if (out) out.onclick = async () => { await api('/api/auth/logout', { method: 'POST' }); location.href = '/'; };
  }
  const ready = api('/api/me').then(r => (r.ok && r.data.user) || null).catch(() => null);
  ready.then(render);
  window.HM = { esc, api, toast, ready, render };
})();
