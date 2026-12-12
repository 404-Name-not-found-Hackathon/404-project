// Listener feed: previews from followed artists, and artist search with follow buttons. API: docs/accounts-spec.md
(() => {
  const $ = id => document.getElementById(id);
  const { esc, api, toast } = HM;

  HM.ready.then(me => {
    if (!me) return (location.href = `/login?next=${encodeURIComponent('/feed')}`);
    if (me.role === 'artist') return (location.href = '/studio');
    $('hello').textContent = `Hi ${me.name.split(' ')[0]}, here’s what’s new`;
    showMe(me); loadFeed(); loadTickets(); search('');
  });

  // your own photo: artists see it next to your name in "followers who listened"
  function showMe(me) {
    $('me').classList.remove('hidden');
    $('meAv').innerHTML = HMAvatar.html(me, 'big');
    $('meAvBtn').textContent = me.avatarUrl ? 'Change photo' : 'Add a profile photo';
    $('meAvDel').classList.toggle('hidden', !me.avatarUrl);
    HM.render(me);
  }
  async function changePhoto(fn) {
    const btn = $('meAvBtn'); btn.disabled = true;
    try { const u = await fn(); if (u) { showMe(u); toast(u.avatarUrl ? 'Photo saved' : 'Photo removed'); } }
    catch (e) { toast(e.message); }
    btn.disabled = false;
  }
  $('meAvBtn').onclick = () => changePhoto(HMAvatar.choose);
  $('meAvDel').onclick = () => changePhoto(HMAvatar.remove);

  async function loadFeed() {
    const r = await api('/api/feed');
    if (!r.ok) { $('feed').innerHTML = `<p class="err">${esc(r.data.error || 'Could not load your feed')}</p>`; return; }
    const items = r.data;
    if (!items.length) {
      $('feed').innerHTML = `<div class="panel empty"><div class="big">🎧</div><h2>Nothing here yet</h2>
        <p class="muted">Follow a few artists below. Their next unreleased tracks show up here first.</p></div>`;
      return;
    }
    $('feed').innerHTML = items.map(p => {
      const left = p.expired ? '<span class="chip">Expired</span>'
        : p.listensLeft != null ? `<span class="chip hot">⏳ ${p.listensLeft} ${p.listensLeft === 1 ? 'listen' : 'listens'} left</span>` : '';
      const done = p.mine === 'reviewed', open = !p.expired || done;
      const tag = done ? '<span class="chip ok">✓ Reviewed</span>' : p.mine === 'started' ? '<span class="chip hot">▶ Not finished</span>'
        : p.expired ? '' : '<span class="chip">New for you</span>';
      const fol = p.visibility === 'followers' ? '<span class="chip">Followers only</span>' : '';
      return `<a class="pcard${!open ? ' expired' : ''}${done ? ' reviewed' : ''}" href="/t/${esc(p.id)}" ${!open ? 'aria-disabled="true"' : ''}>
        <div><h3>“${esc(p.title)}”</h3><span class="by">${HMAvatar.html({ name: p.artistName, avatarUrl: p.artistAvatar }, 'xs')}${esc(p.artistName)} · ${p.versions} versions</span></div>
        <span class="go">${done ? 'See results →' : p.expired ? 'Locked' : p.mine === 'started' ? 'Finish →' : 'Listen →'}</span>
        <div class="badges">${tag}${done ? '' : left}${fol}</div></a>`;
    }).join('');
  }

  // tickets: given by the artist or claimed with points; the fan's name is on the artist's guest list
  async function loadTickets() {
    const [v, pts] = await Promise.all([api('/api/me/vouchers'), api('/api/me/points')]);
    const list = v.ok ? v.data.filter(x => x.status !== 'cancelled') : [];
    const next = pts.ok && pts.data.next;
    $('tickets').classList.remove('hidden');
    $('tkList').innerHTML = (list.length ? list.map(x => {
      const r = x.reward || {}, show = r.concert ? [r.concert.venue, r.concert.date].filter(Boolean).join(' · ') : 'Any show';
      return `<div class="ticket"><div class="tk-stub" aria-hidden="true">🎟️</div>
        <div class="tk-main"><b>${esc(r.title || 'Free ticket')}</b><span>${esc(r.artistName || '')} · ${esc(show)}</span>
          <small>${x.gifted ? `🎁 A gift from ${esc(r.artistName || 'the artist')} for being a loyal fan` : '⭐ Claimed with your points'}</small>
          <em>✓ You’re on the guest list. Say your name at the door.</em></div></div>`;
    }).join('') : `<div class="panel empty"><div class="big">🎟️</div><h2>No tickets yet</h2>
        <p class="muted">Review tracks seriously: artists give free tickets to their most loyal fans.</p></div>`)
      + (next ? `<p class="muted small tk-next">⭐ ${pts.data.balance} points · ${next.missing ? `${next.missing} more for “${esc(next.reward.title)}”` : `enough for “${esc(next.reward.title)}”`}</p>` : '');
    if (location.hash === '#tickets') $('tickets').scrollIntoView({ block: 'start' });
  }
  addEventListener('hashchange', () => { const el = location.hash && document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); });

  let t = null, lastQ = null;
  $('q').oninput = () => { clearTimeout(t); t = setTimeout(() => search($('q').value.trim()), 250); };
  async function search(q) {
    if (q === lastQ) return; lastQ = q;
    const r = await api(`/api/artists?q=${encodeURIComponent(q)}`);
    if (!r.ok) return;
    $('artists').innerHTML = r.data.length ? r.data.map(a => `
      <div class="arow">${HMAvatar.html(a)}
        <div><a href="/a/${esc(a.id)}">${esc(a.name)}</a><small>${a.followers} follower${a.followers === 1 ? '' : 's'} · ${a.previews} preview${a.previews === 1 ? '' : 's'}</small></div>
        <button type="button" class="follow" data-id="${esc(a.id)}" data-name="${esc(a.name)}">Follow</button></div>`).join('')
      : `<p class="muted">No artists called “${esc(q)}” yet.</p>`;
    markFollowing();
  }
  // /api/artists doesn't say who you follow, so ask each profile (few results, cheap)
  async function markFollowing() {
    for (const b of document.querySelectorAll('.follow')) {
      const r = await api(`/api/artists/${encodeURIComponent(b.dataset.id)}`);
      if (r.ok) setBtn(b, r.data.following);
    }
  }
  function setBtn(b, on) { b.classList.toggle('on', on); b.textContent = on ? 'Following' : 'Follow'; b.setAttribute('aria-pressed', String(on)); }
  $('artists').onclick = async e => {
    const b = e.target.closest('.follow'); if (!b) return;
    const on = b.classList.contains('on');
    b.disabled = true;
    const r = await api(`/api/artists/${encodeURIComponent(b.dataset.id)}/follow`, { method: on ? 'DELETE' : 'POST' });
    b.disabled = false;
    if (!r.ok) return toast(r.data.error || 'Could not follow');
    setBtn(b, r.data.following);
    toast(r.data.following ? `You follow ${b.dataset.name} 🎉` : `Unfollowed ${b.dataset.name}`);
    loadFeed();
  };
})();
