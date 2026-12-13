// Top nav shared by every page (one bar, same place, same width everywhere) + small helpers.
// It always sits as the first child of <body>, outside the page's own column, so it looks the same
// on the landing page, the fan player, the dashboard and the door check. Pages without a
// <header id="topnav"> get one. --hn-h holds its height for sticky things under it.
// Logged out: How it works, Live, Log in, Sign up. Artists: Studio, Tickets, Live. Fans: Feed, My tickets, points.
// The avatar opens a profile menu with everything else (public profile, edit profile, tickets, Ask AI, log out).
// window.HM.ready resolves to the logged-in user, or null. The studio logs in without a reload and sends 'hm:me'.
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
  // Sonner-style toasts on every page (sonner.js takes over the #toast element all pages already use)
  if (!window.HMToast && !document.querySelector('script[src="/sonner.js"]')) { const sc = document.createElement('script'); sc.src = '/sonner.js'; document.head.appendChild(sc); }
  if (!document.querySelector('link[href="/nav.css"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/nav.css'; document.head.appendChild(l); }

  function bar() {
    let nav = document.getElementById('topnav');
    if (!nav) { nav = document.createElement('header'); nav.id = 'topnav'; nav.className = 'topnav hn'; }
    if (document.body && document.body.firstElementChild !== nav) document.body.prepend(nav);
    return nav;
  }
  if (document.body) bar(); else document.addEventListener('DOMContentLoaded', bar);
  const setH = () => { const n = document.getElementById('topnav'); if (n) document.documentElement.style.setProperty('--hn-h', n.offsetHeight + 'px'); };
  if (window.ResizeObserver) { const watch = () => new ResizeObserver(setH).observe(bar()); if (document.body) watch(); else document.addEventListener('DOMContentLoaded', watch); }

  const here = location.pathname + location.hash;
  const avatar = (me, cls) => (window.HMAvatar ? HMAvatar.html(me, cls) : `<span class="avatar ${cls}" aria-hidden="true">${esc((me.name || '?').charAt(0).toUpperCase())}</span>`);
  let points = null, lastMe;

  function render(me) {
    lastMe = me;
    const nav = document.body ? bar() : document.getElementById('topnav'); if (!nav) return;
    nav.classList.add('hn');
    const cur = href => (href === location.pathname || (href.includes('#') && here === href) ? ' aria-current="page"' : '');
    const link = (href, label, icon) => `<a class="hn-link" href="${href}"${cur(href)}><span aria-hidden="true">${icon}</span>${label}</a>`;
    const next = encodeURIComponent(location.pathname + location.search);
    let links, right;
    if (!me) {
      links = link('/#how', 'How it works', '✨') + link('/live', 'Live', '🎤');
      right = `<a class="hn-login" href="/login?next=${next}">Log in</a><a class="hn-cta" href="/signup?next=${next}">Sign up</a>`;
    } else {
      links = me.role === 'artist'
        ? link('/studio', 'Studio', '🎚️') + link('/studio#rewards', 'Tickets', '🎟️') + link('/live', 'Live', '🎤')
        : link('/feed', 'Feed', '🎧') + link('/feed#tickets', 'My tickets', '🎟️');
      const pts = me.role !== 'artist' && points ? `<a class="hn-pts" href="/rewards" title="Your points and rewards">⭐ <b>${points.balance}</b></a>` : '';
      right = `${pts}<button type="button" class="hn-me" aria-haspopup="menu" aria-expanded="false" aria-label="Your account: ${esc(me.name)}">${avatar(me, 'sm')}<span class="hn-caret" aria-hidden="true">▾</span></button>`;
    }
    nav.innerHTML = `<div class="hn-in"><a class="nav-brand hn-brand" href="${me ? (me.role === 'artist' ? '/studio' : '/feed') : '/'}"><span class="dot"></span>HYPEMAP</a>
      <nav class="hn-links" aria-label="Main">${links}</nav><div class="hn-right">${right}</div>${me ? menu(me) : ''}</div>`;
    setH();
    if (me) wire(nav, me);
  }

  function menu(me) {
    const artist = me.role === 'artist';
    const item = (href, icon, label, extra = '') => `<a role="menuitem" href="${href}" ${extra}><span aria-hidden="true">${icon}</span>${label}</a>`;
    const next = points && points.next ? points.next : null;
    const prog = !artist && points ? `<div class="hm-pts">
        <div class="hm-pts-row"><b>⭐ ${points.balance} points</b><span>${points.today}/${points.dailyCap} today</span></div>
        ${next ? `<div class="hm-bar"><i style="width:${Math.min(100, Math.round(100 * points.balance / Math.max(1, next.reward.cost)))}%"></i></div>
        <small>${next.missing ? `${next.missing} more for “${esc(next.reward.title)}”` : `Enough for “${esc(next.reward.title)}”`}</small>` : '<small>Review tracks seriously to earn points for free tickets.</small>'}
      </div>` : '';
    const items = artist ? [
      item(`/a/${esc(me.id)}`, '👤', 'My public profile'),
      item('/studio#profile', '✏️', 'Edit profile & photo'),
      item('/studio', '🎚️', 'My previews'),
      item('/studio#fans', '💛', 'Top fans & tickets'),
      item('/live', '🎤', 'HypeMap Live'),
    ] : [
      item('/feed', '🎧', 'My feed'),
      item('/feed#tickets', '🎟️', 'My tickets'),
      item('/rewards', '⭐', 'Rewards & points'),
      item('/feed#me', '📸', 'Profile photo'),
    ];
    return `<div class="hn-menu" role="menu" hidden>
      <div class="hm-head">${avatar(me, 'big')}<div><b>${esc(me.name)}</b><span class="hm-role">${artist ? '🎤 Artist' : '🎧 Fan'}</span>${me.email ? `<small>${esc(me.email)}</small>` : ''}</div></div>
      ${prog}
      <div class="hm-items">${items.join('')}
        ${artist && (window.HMChat || document.querySelector('script[src="/chat.js"]')) ? `<button type="button" role="menuitem" class="hm-ai"><span aria-hidden="true">✨</span>Ask HypeMap AI <kbd>Ctrl K</kbd></button>` : ''}
      </div>
      <button type="button" role="menuitem" class="hm-out"><span aria-hidden="true">↩</span>Log out</button>
    </div>`;
  }

  function wire(nav, me) {
    const btn = nav.querySelector('.hn-me'), m = nav.querySelector('.hn-menu');
    const items = () => [...m.querySelectorAll('[role=menuitem]')];
    const open = on => {
      m.hidden = !on; btn.setAttribute('aria-expanded', String(on)); nav.classList.toggle('menu-open', on);
      if (on) items()[0].focus();
    };
    btn.onclick = e => { e.stopPropagation(); open(m.hidden); };
    document.addEventListener('click', e => { if (!m.hidden && !e.target.closest('.hn-menu, .hn-me')) open(false); });
    nav.addEventListener('keydown', e => {
      if (m.hidden) return;
      if (e.key === 'Escape') { open(false); btn.focus(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); const list = items(), i = list.indexOf(document.activeElement);
        list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus();
      }
    });
    m.addEventListener('click', async e => {
      if (e.target.closest('.hm-out')) { await api('/api/auth/logout', { method: 'POST' }); try { sessionStorage.removeItem('hm-chat-v2'); } catch {} location.href = '/'; return; }
      if (e.target.closest('.hm-ai')) { open(false); if (window.HMChat) HMChat.open(); return; }
      const a = e.target.closest('a');
      // same page, different section: just scroll there and close
      if (a && a.pathname === location.pathname && a.hash) { open(false); setTimeout(() => dispatchEvent(new HashChangeEvent('hashchange')), 0); }
    });
  }

  // fans see their points in the bar and in the menu
  async function withPoints(me) {
    if (me && me.role !== 'artist') { const r = await api('/api/me/points'); points = r.ok ? r.data : null; }
    render(me);
  }
  // a little glass when the page scrolls under the bar
  addEventListener('scroll', () => { const n = document.getElementById('topnav'); if (n) n.classList.toggle('scrolled', scrollY > 8); }, { passive: true });
  document.addEventListener('hm:me', e => { if (!lastMe || !e.detail || lastMe.id !== e.detail.id) withPoints(e.detail); });

  const ready = api('/api/me').then(r => (r.ok && r.data.user) || null).catch(() => null);
  ready.then(withPoints);
  window.HM = { esc, api, toast, ready, render: me => withPoints(me) };
})();
