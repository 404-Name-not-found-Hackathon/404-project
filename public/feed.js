// Listener feed: previews from followed artists, and artist search with follow buttons. API: docs/accounts-spec.md
(() => {
  const $ = id => document.getElementById(id);
  const { esc, api, toast } = HM;

  // Watermelon-style effects (fx.js): cards rise in one after another, a soft light follows the pointer
  if (window.HMFx) {
    HMFx.auto('#feed .pcard, #recList .arow, #tkList .ticket', 'reveal', { stagger: 60 });
    HMFx.auto('#feed .pcard, #recList .arow, #artists .arow, .ticket', 'spotlight');
  }

  HM.ready.then(me => {
    if (!me) return (location.href = `/login?next=${encodeURIComponent('/feed')}`);
    if (me.role === 'artist') return (location.href = '/studio');
    $('hello').textContent = `Hi ${me.name.split(' ')[0]}, here’s what’s new`;
    showMe(me); loadFeed(); loadTickets(); loadNews(); search(''); initGenres(me);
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

  // "You called it": the artist released the version this fan ranked #1. New ones celebrate once, then stay as a small note.
  async function loadNews() {
    const r = await api('/api/me/news'); if (!r.ok || !r.data.length) return;
    const fresh = r.data.filter(n => !n.seen), show = (fresh.length ? fresh : r.data).slice(0, 3);
    const box = document.createElement('section'); box.className = 'called-it'; box.setAttribute('aria-label', 'You called it');
    box.innerHTML = show.map(n => `<div class="ci-card${n.seen ? ' seen' : ''}"><span class="ci-em" aria-hidden="true">🎯</span>
      <div><b>You called it!</b><span>${esc(n.artist)} released “${esc(n.label)}” of “${esc(n.title)}”, the version you ranked first.</span></div>
      <em>+${n.points}</em></div>`).join('');
    $('feed').insertAdjacentElement('beforebegin', box);
    if (fresh.length) {
      api('/api/me/news/seen', { method: 'POST', body: '{}' });
      if (window.HMFx && HMFx.confetti) { const rc = box.getBoundingClientRect(); setTimeout(() => HMFx.confetti({ x: rc.left + rc.width / 2, y: rc.top + 20 }), 400); }
    }
  }

  // tickets: given by the artist or claimed with points; the fan's name is on the artist's guest list
  async function loadTickets() {
    const [v, pts] = await Promise.all([api('/api/me/vouchers'), api('/api/me/points')]);
    const list = v.ok ? v.data.filter(x => x.status !== 'cancelled') : [];
    const next = pts.ok && pts.data.next;
    $('tickets').classList.remove('hidden');
    $('tkList').innerHTML = (list.length ? list.map(x => {
      const r = x.reward || {}, show = r.concert ? [r.concert.venue, r.concert.date].filter(Boolean).join(' · ') : 'Any show';
      const used = x.status === 'redeemed';
      return `<div class="ticket${used ? ' used' : ''}">
        <button type="button" class="tk-qr" data-qr="${esc(x.qr || '')}" data-code="${esc(x.code)}" data-title="${esc(r.title || 'Free ticket')}" data-show="${esc(`${r.artistName || ''} · ${show}`)}" ${!x.qr || used ? 'disabled' : ''} aria-label="Show the QR code full screen">
          ${x.qr ? `<img src="${esc(x.qr)}" alt="" width="84" height="84">` : '🎟️'}</button>
        <div class="tk-main"><b>${esc(r.title || 'Free ticket')}</b><span>${esc(r.artistName || '')} · ${esc(show)}</span>
          <small>${x.gifted ? `🎁 A gift from ${esc(r.artistName || 'the artist')} for being a loyal fan` : '⭐ Claimed with your points'}</small>
          <em>${used ? '✓ Used at the door' : 'Tap the QR and show it at the door'}</em><code>${esc(x.code)}</code></div></div>`;
    }).join('') : `<div class="panel empty"><div class="big">🎟️</div><h2>No tickets yet</h2>
        <p class="muted">Review tracks seriously: artists give free tickets to their most loyal fans.</p></div>`)
      + (next ? `<p class="muted small tk-next">⭐ ${pts.data.balance} points · ${next.missing ? `${next.missing} more for “${esc(next.reward.title)}”` : `enough for “${esc(next.reward.title)}”`}</p>` : '')
      + (next && !next.missing ? `<button type="button" class="tk-claim" id="tkClaim">🎟️ Claim “${esc(next.reward.title)}” for ${next.reward.cost} points</button>` : '');
    if ($('tkClaim')) $('tkClaim').onclick = async () => {
      $('tkClaim').disabled = true;
      if (await HMPoints.claim(next.reward)) { toast('You’re on the guest list 🎟️'); HM.render(await HM.ready); loadTickets(); }
      else if ($('tkClaim')) $('tkClaim').disabled = false;
    };
    if (location.hash === '#tickets') $('tickets').scrollIntoView({ block: 'start' });
  }
  // the ticket full screen, bright, for the scanner at the door
  document.addEventListener('click', e => {
    const b = e.target.closest('.tk-qr'); if (!b || b.disabled) return;
    const o = document.createElement('div'); o.className = 'tk-full'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-label', 'Your ticket');
    o.innerHTML = `<div class="tk-sheet"><b>${esc(b.dataset.title)}</b><span>${esc(b.dataset.show)}</span>
      <img src="${esc(b.dataset.qr)}" alt="QR code of your ticket"><code>${esc(b.dataset.code)}</code>
      <p>Show this at the door. Turn your screen brightness up.</p><button type="button">Close</button></div>`;
    const close = () => { o.remove(); b.focus(); };
    o.addEventListener('click', ev => { if (ev.target === o || ev.target.closest('button')) close(); });
    o.addEventListener('keydown', ev => { if (ev.key === 'Escape') close(); });
    document.body.appendChild(o); o.querySelector('button').focus();
  });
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
  // ---------- artists you might like (genres) ----------
  let GENRES = [], MAXG = 5, mine = [], recTimer = null;
  const label = k => (GENRES.find(g => g.key === k) || { label: k }).label;
  async function initGenres(me) {
    const r = await api('/api/genres'); if (!r.ok) return;
    GENRES = r.data.genres; MAXG = r.data.max.listener; mine = me.genres || [];
    renderChips();
    const follows = (await api('/api/feed')).data || [];
    if (!mine.length && !follows.length) togglePick(true, 'What do you listen to? Pick a few genres (up to 5) and we’ll find artists for you.');
    loadRecs();
  }
  function renderChips() {
    $('gchips').innerHTML = GENRES.map(g => `<button type="button" class="gchip ghost" data-g="${esc(g.key)}" aria-pressed="${mine.includes(g.key)}">${esc(g.label)}</button>`).join('');
  }
  function togglePick(open, hint) {
    $('genrePick').classList.toggle('hidden', !open); $('tuneBtn').setAttribute('aria-expanded', String(open));
    if (hint) $('pickHint').textContent = hint;
  }
  $('tuneBtn').onclick = () => togglePick($('genrePick').classList.contains('hidden'));
  $('gchips').onclick = async e => {
    const b = e.target.closest('.gchip'); if (!b) return;
    const k = b.dataset.g, on = mine.includes(k);
    if (!on && mine.length >= MAXG) return toast(`Up to ${MAXG} genres. Remove one first.`);
    mine = on ? mine.filter(x => x !== k) : [...mine, k];
    b.setAttribute('aria-pressed', String(!on));
    const r = await api('/api/me', { method: 'PATCH', body: JSON.stringify({ genres: mine }) });
    if (!r.ok) return toast(r.data.error || 'Could not save');
    clearTimeout(recTimer); recTimer = setTimeout(loadRecs, 250);
  };
  async function loadRecs() {
    const r = await api('/api/me/recommendations');
    if (!r.ok) return;
    $('recs').classList.toggle('hidden', !r.data.length && $('genrePick').classList.contains('hidden'));
    $('recList').innerHTML = r.data.map(a => {
      const why = a.because.length ? `Because you like ${a.because.slice(0, 2).map(label).join(' & ')}` : 'Popular on HypeMap';
      return `<div class="arow rec">${HMAvatar.html(a)}
        <div><a href="/a/${esc(a.id)}">${esc(a.name)}</a><small class="because">${esc(why)} · ${a.followers} follower${a.followers === 1 ? '' : 's'}</small>
          ${a.genres.length ? `<span class="gtags">${a.genres.map(g => `<span class="gtag${a.because.includes(g) ? ' hit' : ''}">${esc(label(g))}</span>`).join('')}</span>` : ''}</div>
        <button type="button" class="follow" data-id="${esc(a.id)}" data-name="${esc(a.name)}" data-rec="1">Follow</button></div>`;
    }).join('');
  }

  const onFollowClick = async e => {
    const b = e.target.closest('.follow'); if (!b) return;
    const on = b.classList.contains('on');
    b.disabled = true;
    const r = await api(`/api/artists/${encodeURIComponent(b.dataset.id)}/follow`, { method: on ? 'DELETE' : 'POST' });
    b.disabled = false;
    if (!r.ok) return toast(r.data.error || 'Could not follow');
    setBtn(b, r.data.following);
    toast(r.data.following ? `You follow ${b.dataset.name} 🎉` : `Unfollowed ${b.dataset.name}`);
    loadFeed();
    if (b.dataset.rec) { clearTimeout(recTimer); recTimer = setTimeout(loadRecs, 1200); } // show the next suggestion
  };
  $('artists').onclick = onFollowClick;
  $('recList').onclick = onFollowClick;
})();
