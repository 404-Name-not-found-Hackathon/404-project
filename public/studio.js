// Artist studio: my previews, expiry limit, visibility, profile. API: docs/accounts-spec.md
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);
let me = null, previews = [];

async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body && typeof opts.body === 'string' ? { 'Content-Type': 'application/json', ...(opts.headers || {}) } : opts.headers });
  let data = null; try { data = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, data: data || {} };
}
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2500);
}

// ---------- session ----------
async function boot() {
  const r = await api('/api/me');
  ['auth', 'notArtist', 'app', 'nav'].forEach(id => show(id, false));
  if (!r.ok || !r.data.user) return show('auth');
  me = r.data.user;
  show('nav');
  if (me.role !== 'artist') { $('profileLink').classList.add('hidden'); return show('notArtist'); }
  $('profileLink').href = `/a/${me.id}`;
  $('hello').textContent = `${me.name}’s previews`;
  $('pName').value = me.name; $('pBio').value = me.bio || '';
  showPhoto(); showGenres();
  openProfileFromHash();
  show('app');
  document.dispatchEvent(new CustomEvent('hm:me', { detail: me }));
  if (new URLSearchParams(location.search).get('new')) openCreate();
  await loadPreviews();
}

$('loginForm').onsubmit = async e => {
  e.preventDefault(); $('lMsg').textContent = '';
  const r = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: $('lEmail').value, password: $('lPass').value }) });
  if (!r.ok) return ($('lMsg').textContent = r.data.error || 'Could not log in');
  boot();
};
$('signupForm').onsubmit = async e => {
  e.preventDefault(); $('sMsg').textContent = '';
  const r = await api('/api/auth/register', { method: 'POST',
    body: JSON.stringify({ name: $('sName').value, email: $('sEmail').value, password: $('sPass').value, role: 'artist' }) });
  if (!r.ok) return ($('sMsg').textContent = r.data.error || 'Could not create the account');
  boot();
};
$('logout').onclick = async () => { await api('/api/auth/logout', { method: 'POST' }); location.reload(); };

// ---------- previews list ----------
async function loadPreviews() {
  const r = await api('/api/me/previews');
  if (!r.ok) { $('list').innerHTML = `<p class="err">${esc(r.data.error || 'Could not load your previews')}</p>`; return; }
  previews = r.data; render();
}

function limitLabel(p) {
  if (p.maxListens == null) return `<b>${p.listens}</b> listens · no limit`;
  return `<b>${p.listens}</b> of ${p.maxListens} listens · ${p.expired ? 'expired' : `<b>${p.listensLeft}</b> left`}`;
}

function render() {
  const live = previews.filter(p => p.ready && !p.expired).length;
  const listens = previews.reduce((a, p) => a + p.listens, 0);
  $('summary').textContent = previews.length
    ? `${previews.length} preview${previews.length === 1 ? '' : 's'} · ${live} live · ${listens} listens in total` : '';
  if (!previews.length) {
    $('list').innerHTML = `<div class="panel st-empty"><h2>No previews yet</h2>
      <p class="muted">Upload 2–3 versions of an unreleased track and let your fans pick.</p>
      <button type="button" data-act="new">+ New preview</button></div>`;
    return;
  }
  $('list').innerHTML = previews.map(p => {
    const pct = p.maxListens ? Math.min(100, Math.round(100 * p.listens / p.maxListens)) : 0;
    const limitVal = p.maxListens == null ? '' : p.maxListens;
    return `
    <article class="pv${!p.ready ? ' incomplete' : p.expired ? ' expired' : ''}" data-id="${esc(p.id)}">
      <div class="pv-head">
        <h3>${esc(p.title)}</h3>
        <div class="pv-badges">
          ${!p.ready ? '<span class="pill warn">Upload incomplete</span>' : p.expired ? '<span class="pill exp">Expired</span>' : '<span class="pill live">Live</span>'}
          ${p.visibility === 'followers' ? '<span class="pill fol">Followers only</span>' : '<span class="pill fol">Anyone with link</span>'}
        </div>
      </div>
      <div class="meter" aria-label="Listens used">
        ${p.maxListens ? `<div class="meter-bar"><div style="width:${pct}%"></div></div>` : ''}
        <div class="meter-text"><span>${limitLabel(p)}</span><span>${p.sessions} finished · ${p.versions} versions</span></div>
      </div>
      ${!p.ready ? `<div class="pv-missing" role="group" aria-label="Finish the upload">
        <p><b>Fans can’t see this preview yet.</b> ${(p.missing || []).length === 1 ? 'One version has' : `${(p.missing || []).length} versions have`} no audio, probably because the upload stopped. Add ${(p.missing || []).length === 1 ? 'it' : 'them'} to publish.</p>
        ${(p.missing || []).map(i => `<label class="pv-file"><span>Version ${'ABC'[i]} · ${esc((p.versionLabels || [])[i] || '')}</span>
          <input type="file" accept="audio/*" data-missing="${i}"></label>`).join('')}
        <button type="button" class="primary" data-act="retry">Upload and publish</button>
        <p class="small err" data-retry-msg role="alert"></p>
      </div>` : ''}
      <div class="pv-actions">
        <a class="btn ghost" href="${esc(p.dashboardUrl)}">Dashboard →</a>
        <button type="button" class="ghost" data-act="copy">Copy fan link</button>
        <button type="button" class="ghost" data-act="edit" aria-expanded="false">Edit</button>
      </div>
      <form class="pv-edit hidden" data-act="save">
        <div class="row2">
          <div><label>Expires after (listens, empty = never)</label>
            <input type="number" min="1" max="10000" inputmode="numeric" name="max" value="${limitVal}" placeholder="Never"></div>
          <div><label>Who can listen</label>
            <select name="vis"><option value="link"${p.visibility !== 'followers' ? ' selected' : ''}>Anyone with the link</option>
            <option value="followers"${p.visibility === 'followers' ? ' selected' : ''}>Followers only</option></select></div>
        </div>
        <div class="pv-crit"><label>What fans rate</label><div class="st-chips">${CRIT_CHOICES.map(([k, l]) =>
          `<label><input type="checkbox" name="crit" value="${k}"${(p.criteria || []).includes(k) ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        ${p.expired ? '<p class="small muted" style="margin:10px 0 0">Raise the limit to open it again for new listeners.</p>' : ''}
        <div class="pv-save-row"><button type="submit">Save</button>
          <button type="button" class="ghost danger" data-act="delete">Delete preview</button></div>
      </form>
    </article>`;
  }).join('');
}

$('list').addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (el.dataset.act === 'new') return openCreate();
  const card = el.closest('.pv'); if (!card) return;
  const p = previews.find(x => x.id === card.dataset.id);
  if (el.dataset.act === 'retry') return retryUpload(card, p, el);
  if (el.dataset.act === 'copy') {
    const link = `${location.origin}/t/${p.id}`;
    try { await navigator.clipboard.writeText(link); toast('Fan link copied'); } catch { prompt('Fan link', link); }
  }
  if (el.dataset.act === 'delete') {
    // two taps, no pop-up: the first one says what goes, the second (within 5 s) deletes
    if (!el.dataset.armed) {
      el.dataset.armed = '1'; el.classList.add('armed');
      el.textContent = p.sessions ? `Tap again to delete (${p.sessions} review${p.sessions === 1 ? '' : 's'} too)` : 'Tap again to delete';
      clearTimeout(el.t); el.t = setTimeout(() => { delete el.dataset.armed; el.classList.remove('armed'); el.textContent = 'Delete preview'; }, 5000);
      return;
    }
    clearTimeout(el.t); el.disabled = true; el.setAttribute('aria-busy', 'true');
    const r = await api(`/api/tests/${p.id}`, { method: 'DELETE' });
    if (!r.ok) { el.disabled = false; el.removeAttribute('aria-busy'); return toast(r.data.error || 'Could not delete'); }
    toast(`Deleted “${p.title}”`); return loadPreviews();
  }
  if (el.dataset.act === 'edit') {
    const f = card.querySelector('.pv-edit'); f.classList.toggle('hidden');
    el.setAttribute('aria-expanded', String(!f.classList.contains('hidden')));
  }
});
$('list').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, card = f.closest('.pv'), raw = f.max.value.trim();
  const maxListens = raw === '' ? null : parseInt(raw, 10);
  if (raw !== '' && !(maxListens >= 1 && maxListens <= 10000)) return toast('Use a number from 1 to 10000, or leave it empty');
  const criteria = [...f.querySelectorAll('[name=crit]:checked')].map(i => i.value);
  const r = await api(`/api/tests/${card.dataset.id}`, { method: 'PATCH', body: JSON.stringify({ maxListens, visibility: f.vis.value, criteria }) });
  if (!r.ok) return toast(r.data.error || 'Could not save');
  toast('Saved'); loadPreviews();
});

// Finish an interrupted upload: send only the versions that have no audio yet.
async function retryUpload(card, p, btn) {
  const msg = card.querySelector('[data-retry-msg]'), inputs = [...card.querySelectorAll('[data-missing]')];
  if (inputs.some(i => !i.files[0])) return (msg.textContent = 'Choose an audio file for every missing version.');
  const key = new URL(p.dashboardUrl, location.origin).searchParams.get('key');
  btn.disabled = true; msg.textContent = '';
  try {
    for (const [n, inp] of inputs.entries()) {
      btn.textContent = `Uploading ${n + 1}/${inputs.length}…`;
      const f = inp.files[0], d = await audioDuration(f);
      const up = await fetch(`/api/tests/${p.id}/versions/${inp.dataset.missing}/audio?key=${encodeURIComponent(key)}&duration=${d || ''}`,
        { method: 'PUT', headers: { 'Content-Type': f.type || 'audio/mpeg' }, body: f });
      if (!up.ok) throw new Error((await up.json().catch(() => ({}))).error || 'Upload failed');
    }
    toast('Preview published 🎉'); await loadPreviews();
  } catch (err) { msg.textContent = err.message; btn.disabled = false; btn.textContent = 'Upload and publish'; }
}

// ---------- create ----------
function renderVersionInputs() {
  const n = +$('cCount').value;
  const old = [...document.querySelectorAll('#cVersions [data-label]')].map(i => i.value);
  $('cVersions').innerHTML = Array.from({ length: n }, (_, i) => `
    <div class="row">
      <div><label for="vl${i}">Version ${'ABC'[i]} label (only you see it)</label>
        <input id="vl${i}" type="text" data-label maxlength="60" value="${esc(old[i] || ['Original mix', 'Shorter intro', 'Alt chorus'][i])}"></div>
      <div><label for="vf${i}">Audio file</label><input id="vf${i}" type="file" accept="audio/*" data-file></div>
    </div>`).join('');
}
function openCreate() { show('createForm'); $('cTitle').focus(); $('createForm').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
$('newBtn').onclick = openCreate;
$('cancelNew').onclick = () => show('createForm', false);
$('cCount').onchange = renderVersionInputs;
$('cLimit').onchange = () => show('cCustom', document.querySelector('[name=limit]:checked').value === 'custom');
renderVersionInputs();

function audioDuration(file) {
  return new Promise(resolve => {
    const a = new Audio(); a.preload = 'metadata';
    a.onloadedmetadata = () => { resolve(isFinite(a.duration) ? a.duration : null); URL.revokeObjectURL(a.src); };
    a.onerror = () => resolve(null);
    a.src = URL.createObjectURL(file);
  });
}

$('createForm').onsubmit = async e => {
  e.preventDefault();
  const msg = t => ($('cMsg').textContent = t);
  const title = $('cTitle').value.trim();
  const files = [...document.querySelectorAll('#cVersions [data-file]')].map(i => i.files[0]);
  const labels = [...document.querySelectorAll('#cVersions [data-label]')].map(i => i.value);
  const limit = document.querySelector('[name=limit]:checked').value;
  const maxListens = limit === '' ? null : limit === 'custom' ? parseInt($('cCustom').value, 10) : +limit;
  if (!title) return msg('Give the track a title.');
  if (files.some(f => !f)) return msg('Add an audio file for every version.');
  if (limit === 'custom' && !(maxListens >= 1 && maxListens <= 10000)) return msg('Custom limit: a number from 1 to 10000.');
  msg(''); $('cGo').disabled = true;
  try {
    const r = await api('/api/tests', { method: 'POST', body: JSON.stringify({ title, question: $('cQuestion').value,
      versionCount: files.length, labels, maxListens, visibility: document.querySelector('[name=vis]:checked').value,
      criteria: [...document.querySelectorAll('#createForm [name=crit]:checked')].map(i => i.value) }) });
    if (!r.ok) throw new Error(r.data.error);
    for (let i = 0; i < files.length; i++) {
      $('cGo').textContent = `Uploading ${i + 1}/${files.length}…`;
      const d = await audioDuration(files[i]);
      const up = await fetch(`/api/tests/${r.data.id}/versions/${i}/audio?key=${encodeURIComponent(r.data.adminKey)}&duration=${d || ''}`,
        { method: 'PUT', headers: { 'Content-Type': files[i].type || 'audio/mpeg' }, body: files[i] });
      if (!up.ok) throw new Error((await up.json().catch(() => ({}))).error || 'Upload failed');
    }
    $('createForm').reset(); renderVersionInputs(); show('cCustom', false); show('createForm', false);
    toast('Preview published 🎉'); await loadPreviews();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    msg(`${err.message || 'Something went wrong'}. The preview is saved as “Upload incomplete”: finish it from the list.`);
    loadPreviews();
  }
  $('cGo').disabled = false; $('cGo').textContent = 'Publish preview';
};

// what fans can be asked to rate (the edit panel; the create form has the same choices)
const CRIT_CHOICES = [['hook', '🪝 Hook'], ['vocals', '🎤 Vocals'], ['production', '🎛️ Production'], ['vibe', '✨ Vibe']];

// ---------- profile ----------
// genres: up to 3, they drive "Artists you might like" in fans' feeds
async function showGenres() {
  const r = await api('/api/genres'); if (!r.ok) return;
  const max = r.data.max.artist;
  $('pGenres').innerHTML = r.data.genres.map(g => `<label><input type="checkbox" value="${esc(g.key)}"${(me.genres || []).includes(g.key) ? ' checked' : ''}><span>${esc(g.label)}</span></label>`).join('');
  $('pGenres').onchange = e => {
    if (document.querySelectorAll('#pGenres input:checked').length > max) { e.target.checked = false; toast(`Up to ${max} genres`); }
  };
}
// /studio#profile (the photo in the top nav) opens the Profile panel
function openProfileFromHash() {
  if (location.hash !== '#profile') return;
  $('profile').open = true;
  setTimeout(() => $('profile').scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
}
addEventListener('hashchange', openProfileFromHash);
function showPhoto() {
  $('pAvatar').innerHTML = HMAvatar.html(me, 'huge');
  $('pAvBtn').textContent = me.avatarUrl ? 'Change photo' : 'Upload photo';
  $('pAvDel').classList.toggle('hidden', !me.avatarUrl);
}
async function changePhoto(fn) {
  $('pAvBtn').disabled = true;
  try { const u = await fn(); if (u) { me = u; showPhoto(); toast(u.avatarUrl ? 'Photo saved' : 'Photo removed'); } }
  catch (e) { toast(e.message); }
  $('pAvBtn').disabled = false;
}
$('pAvBtn').onclick = () => changePhoto(HMAvatar.choose);
$('pAvDel').onclick = () => changePhoto(HMAvatar.remove);
$('profileForm').onsubmit = async e => {
  e.preventDefault();
  const genres = [...document.querySelectorAll('#pGenres input:checked')].map(i => i.value);
  const r = await api('/api/me', { method: 'PATCH', body: JSON.stringify({ name: $('pName').value, bio: $('pBio').value, genres }) });
  $('pMsg').textContent = r.ok ? 'Saved.' : (r.data.error || 'Could not save');
  if (r.ok) { me = r.data.user; $('hello').textContent = `${me.name}’s previews`; }
};

boot();

// Watermelon-style animated choice: a pill slides to the picked option (fx.js)
if (window.HMFx) HMFx.segmented('#createForm .st-chips');
