// Public artist profile /a/:id with a Follow button and their previews. API: docs/accounts-spec.md
(() => {
  let GENRES = {};
  const genreLabel = k => GENRES[k] || k;
  const genresReady = fetch('/api/genres').then(r => r.json()).then(d => { GENRES = Object.fromEntries(d.genres.map(g => [g.key, g.label])); }).catch(() => {});
  const $ = id => document.getElementById(id);
  const { esc, api, toast } = HM;
  // "Followed by": a stack of follower photos (Watermelon-style avatar group); just the photos, no names
  const faces = d => {
    const list = (d.followerFaces || []).slice(0, 5), more = (d.followers || 0) - list.length;
    if (!list.length) return '';
    return `<div class="av-group"><span class="av-stack" aria-hidden="true">${list.map(u => HMAvatar.html({ name: '', avatarUrl: u })).join('')}${
      more > 0 ? `<span class="avatar more">+${more > 99 ? '99' : more}</span>` : ''}</span><span>Fans already listening</span></div>`;
  };
  const artistId = decodeURIComponent(location.pathname.split('/').pop());
  let me = null, data = null;

  HM.ready.then(async u => { me = u; await load(); });

  async function load() {
    const r = await api(`/api/artists/${encodeURIComponent(artistId)}`);
    if (!r.ok) {
      $('profile').innerHTML = `<p class="eyebrow">Artist</p><h1>Artist not found</h1><p class="lead">The link may be wrong. <a href="/feed">Find artists</a></p>`;
      return;
    }
    await genresReady;
    data = r.data; const a = data.artist, own = me && me.id === a.id;
    document.title = `${a.name} · HypeMap`;
    const btn = own ? `<a class="btn ghost" href="/studio">Edit in Studio</a>`
      : !me ? `<a class="btn follow" href="/login?next=${encodeURIComponent(location.pathname)}">Log in to follow</a>`
      : me.role === 'listener' ? `<button type="button" class="follow${data.following ? ' on' : ''}" id="followBtn" aria-pressed="${data.following}">${data.following ? 'Following' : 'Follow'}</button>` : '';
    $('profile').innerHTML = `
      <p class="eyebrow">Artist</p>
      <div class="phead">${HMAvatar.html(a, 'big')}
        <div><h1>${esc(a.name)}</h1><span class="pstats" id="fcount">${count(data.followers)}</span>
          ${faces(data)}
          ${(a.genres || []).length ? `<span class="gtags">${a.genres.map(g => `<span class="gtag">${esc(genreLabel(g))}</span>`).join('')}</span>` : ''}</div></div>
      ${a.bio ? `<p class="pbio">${esc(a.bio)}</p>` : ''}
      <div class="pactions">${btn}<button type="button" class="ghost" id="shareBtn">Share</button></div>`;
    $('shareBtn').onclick = share;
    if ($('followBtn')) $('followBtn').onclick = follow;
    renderPreviews();
  }
  const count = n => `${n} follower${n === 1 ? '' : 's'} · ${data.previews.length} preview${data.previews.length === 1 ? '' : 's'}`;

  function renderPreviews() {
    $('pvTitle').classList.remove('hidden');
    $('previews').innerHTML = data.previews.length ? data.previews.map(p => `
      <a class="pcard${p.expired && p.mine !== 'reviewed' ? ' expired' : ''}${p.mine === 'reviewed' ? ' reviewed' : ''}" href="/t/${esc(p.id)}">
        <div><h3>“${esc(p.title)}”</h3><span class="by">${p.versions} versions${p.visibility === 'followers' ? ' · followers only' : ''}</span></div>
        <span class="go">${p.mine === 'reviewed' ? 'Your review →' : p.expired ? 'Locked' : p.mine === 'started' ? 'Finish →' : 'Listen →'}</span>
        <div class="badges">${p.mine === 'reviewed' ? '<span class="chip ok">✓ Reviewed</span>' : p.mine === 'started' ? '<span class="chip hot">▶ Not finished</span>' : ''}${
          p.mine === 'reviewed' ? '' : p.expired ? '<span class="chip">Expired</span>' : p.listensLeft != null ? `<span class="chip hot">⏳ ${p.listensLeft} left</span>` : '<span class="chip">Open</span>'}</div></a>`).join('')
      : `<div class="panel empty"><p class="muted">No previews yet. Follow to hear the next one first.</p></div>`;
  }

  async function follow() {
    const b = $('followBtn'), on = b.classList.contains('on');
    b.disabled = true;
    const r = await api(`/api/artists/${encodeURIComponent(artistId)}/follow`, { method: on ? 'DELETE' : 'POST' });
    b.disabled = false;
    if (!r.ok) return toast(r.data.error || 'Could not follow');
    b.classList.toggle('on', r.data.following); b.textContent = r.data.following ? 'Following' : 'Follow'; b.setAttribute('aria-pressed', String(r.data.following));
    $('fcount').textContent = count(r.data.followers);
    toast(r.data.following ? `You follow ${data.artist.name} 🎉 New previews will show up in your feed.` : 'Unfollowed');
    if (r.data.following) { const ret = new URLSearchParams(location.search).get('back'); if (ret && /^\/t\/[\w-]+$/.test(ret)) setTimeout(() => (location.href = ret), 900); }
  }
  async function share() {
    const url = location.origin + location.pathname;
    if (navigator.share) { try { await navigator.share({ title: `${data.artist.name} on HypeMap`, url }); return; } catch {} }
    try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { prompt('Link', url); }
  }
})();
