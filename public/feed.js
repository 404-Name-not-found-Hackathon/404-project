// Listener feed: previews from followed artists, and artist search with follow buttons. API: docs/accounts-spec.md
(() => {
  const $ = id => document.getElementById(id);
  const { esc, api, toast } = HM;
  const initial = n => esc((n || '?').trim().charAt(0).toUpperCase());

  HM.ready.then(me => {
    if (!me) return (location.href = `/login?next=${encodeURIComponent('/feed')}`);
    if (me.role === 'artist') return (location.href = '/studio');
    $('hello').textContent = `Hi ${me.name.split(' ')[0]}, here’s what’s new`;
    loadFeed(); search('');
  });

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
        <div><h3>“${esc(p.title)}”</h3><span class="by">${esc(p.artistName)} · ${p.versions} versions</span></div>
        <span class="go">${done ? 'See results →' : p.expired ? 'Locked' : p.mine === 'started' ? 'Finish →' : 'Listen →'}</span>
        <div class="badges">${tag}${done ? '' : left}${fol}</div></a>`;
    }).join('');
  }

  let t = null, lastQ = null;
  $('q').oninput = () => { clearTimeout(t); t = setTimeout(() => search($('q').value.trim()), 250); };
  async function search(q) {
    if (q === lastQ) return; lastQ = q;
    const r = await api(`/api/artists?q=${encodeURIComponent(q)}`);
    if (!r.ok) return;
    $('artists').innerHTML = r.data.length ? r.data.map(a => `
      <div class="arow"><span class="avatar" aria-hidden="true">${initial(a.name)}</span>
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
