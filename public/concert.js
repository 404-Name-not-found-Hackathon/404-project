// Fan review of a live show: check in with the show code, rate songs (+ tags), rate the night.
const $ = id => document.getElementById(id);
const concertId = location.pathname.split('/').pop();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let show, songs = {}, criteria = {};

function getFanId() {
  try {
    let id = localStorage.getItem('hm_fan');
    if (!id || !/^[\w-]{8,64}$/.test(id)) { id = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('hm_fan', id); }
    return id;
  } catch { return null; }
}
const fanId = getFanId();
function screen(id) { ['checkin', 'songs', 'show', 'thanks'].forEach(s => $(s).classList.toggle('hidden', s !== id)); window.scrollTo(0, 0); }
function burst(x, y, emojis, n) {
  for (let k = 0; k < n; k++) {
    const s = document.createElement('span'); s.textContent = emojis[k % emojis.length];
    s.style.left = `${x}px`; s.style.top = `${y}px`;
    s.style.setProperty('--dx', `${(Math.random() - 0.5) * 160}px`); s.style.setProperty('--dy', `${100 + Math.random() * 140}px`);
    s.style.setProperty('--rot', `${(Math.random() - 0.5) * 80}deg`); s.style.animationDelay = `${k * 25}ms`;
    $('fx').appendChild(s); setTimeout(() => s.remove(), 1100);
  }
}
const FACES = ['😐', '🙂', '😃', '🤩', '🔥'];

fetch(`/api/concerts/${concertId}`).then(r => r.json()).then(c => {
  if (c.error) { $('title').textContent = 'This show does not exist.'; return; }
  show = c;
  document.title = `${c.artist} live · HypeMap`;
  $('when').textContent = `Live review${c.date ? ' · ' + c.date : ''}`;
  $('title').textContent = `Were you at ${c.artist}?`;
  $('sub').textContent = `${c.venue} · ${c.setlist.length} songs. Tell the artist which ones won the room.`;
  $('social').textContent = c.reviews ? `🤘 ${c.reviews} ${c.reviews === 1 ? 'fan has' : 'fans have'} reviewed the show` : '✨ Be the first to review the show';
  let done = c.alreadyReviewed; try { done = done || localStorage.getItem(`hm_gig_${concertId}`) === '1'; } catch {}
  if (done) { screen('thanks'); $('thanksTitle').textContent = 'Already counted 👌'; $('thanksText').textContent = 'You already reviewed this show. Thank you!'; return; }
  const q = new URLSearchParams(location.search).get('code');
  if (q) $('code').value = q.replace(/\D/g, '').slice(0, 4);
  checkCode();
  renderSongs(); renderCriteria();
});

// Show code: checked as soon as 4 digits are in. Right: turns green + one bounce. Wrong: short shake + vibrate.
let codeOk = false, checking = null;
async function checkCode() {
  const el = $('code'), code = el.value;
  el.classList.remove('ok', 'bad');
  codeOk = false; $('start').disabled = true;
  if (!/^\d{4}$/.test(code)) return;
  const mine = checking = code;
  let r;
  try { r = await fetch(`/api/concerts/${concertId}/check-code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }); } catch { r = null; }
  if (mine !== checking || el.value !== code) return; // the fan kept typing
  if (!r) { $('codeHint').textContent = 'No connection. Check your internet.'; return; }
  if (r.status === 429) { $('codeHint').textContent = 'Too many wrong codes. Try again later.'; el.classList.add('bad'); return; }
  const { ok } = await r.json();
  void el.offsetWidth; // restart the animation
  if (ok) {
    codeOk = true; el.classList.add('ok'); $('start').disabled = false;
    $('codeHint').textContent = 'You were there 🤘 Let\'s go.';
  } else {
    el.classList.add('bad'); if (navigator.vibrate) navigator.vibrate([30, 40, 30]);
    $('codeHint').textContent = 'That code is not right. Check the screen at the venue.';
    setTimeout(() => { if (el.value === code) el.select(); }, 320);
  }
}
$('code').oninput = () => { $('code').value = $('code').value.replace(/\D/g, '').slice(0, 4); checkCode(); };
$('start').onclick = () => screen('songs');

function renderSongs() {
  $('songList').innerHTML = show.setlist.map((t, i) => `
    <div class="song" data-i="${i}">
      <div class="song-top"><span class="num">${i + 1}</span><b>${esc(t)}</b></div>
      <div class="faces">${FACES.map((f, k) => `<button data-k="${k + 1}" aria-label="${k + 1} of 5"><span>${f}</span><small>${k + 1}</small></button>`).join('')}</div>
      <div class="chips tags hidden">${Object.entries(show.songTags).map(([k, l]) => `<button data-tag="${k}">${esc(l)}</button>`).join('')}</div>
    </div>`).join('');
}
$('songList').onclick = e => {
  const card = e.target.closest('.song'); if (!card) return;
  const i = +card.dataset.i;
  const f = e.target.closest('.faces button');
  if (f) {
    const k = +f.dataset.k;
    songs[i] = songs[i] || { tags: [] };
    songs[i].score = k;
    card.querySelectorAll('.faces button').forEach(b => b.classList.toggle('sel', b === f));
    card.classList.add('done'); card.querySelector('.tags').classList.remove('hidden');
    if (k === 5) { const r = f.getBoundingClientRect(); burst(r.left + r.width / 2, r.top, ['🔥', '🤘', '✨'], 5); }
    if (navigator.vibrate) navigator.vibrate(8);
  }
  const t = e.target.closest('.tags button');
  if (t && songs[i]) {
    const tag = t.dataset.tag, has = songs[i].tags.includes(tag);
    songs[i].tags = has ? songs[i].tags.filter(x => x !== tag) : [...songs[i].tags, tag].slice(0, 4);
    t.classList.toggle('sel', !has);
  }
  const n = Object.keys(songs).length;
  $('toShow').disabled = n === 0;
  $('toShow').textContent = n ? `Next: the show (${n}/${show.setlist.length} rated)` : 'Rate at least one song';
};
$('toShow').onclick = () => screen('show');

function renderCriteria() {
  $('critRows').innerHTML = show.criteria.map(c => `
    <div class="rate-row" data-c="${c.key}">
      <div class="rate-label"><b>${c.emoji} ${esc(c.label)}</b></div>
      <div class="stars">${[1, 2, 3, 4, 5].map(k => `<button data-k="${k}">${k}</button>`).join('')}</div>
    </div>`).join('');
}
$('critRows').onclick = e => {
  const b = e.target.closest('button[data-k]'); if (!b) return;
  const row = b.closest('.rate-row');
  criteria[row.dataset.c] = +b.dataset.k;
  row.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); row.classList.add('done');
  if (navigator.vibrate) navigator.vibrate(8);
};

$('send').onclick = async () => {
  $('send').disabled = true; $('send').textContent = 'Sending…'; $('msg').textContent = '';
  let r;
  try {
    r = await fetch(`/api/concerts/${concertId}/reviews`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fanId, code: $('code').value, songs, criteria, comment: $('comment').value }) });
  } catch { r = null; }
  const res = r ? await r.json().catch(() => ({})) : {};
  if (r && r.status === 403 && res.badCode) { screen('checkin'); $('code').focus(); $('sub').textContent = 'That code is not right. Check the screen at the venue.'; $('send').disabled = false; $('send').textContent = 'Send my review'; return; }
  if (r && r.status === 409) { try { localStorage.setItem(`hm_gig_${concertId}`, '1'); } catch {} screen('thanks'); $('thanksTitle').textContent = 'Already counted 👌'; return; }
  if (!r || !r.ok) { $('msg').textContent = res.error || 'Could not send. Check your connection and try again.'; $('send').disabled = false; $('send').textContent = 'Try again'; return; }
  try { localStorage.setItem(`hm_gig_${concertId}`, '1'); } catch {}
  screen('thanks');
  HMPoints.show($('ptsBox'), res.points); // "+N points" and the way to a free ticket
  if (res.fanNumber) { $('rank').innerHTML = `You're reviewer <b>#${res.fanNumber}</b> of this show`; $('rank').classList.remove('hidden'); }
  const best = Object.entries(songs).sort((a, b) => b[1].score - a[1].score)[0];
  prepareCard(res.fanNumber, best ? show.setlist[best[0]] : null);
  if (best) {
    $('topSong').innerHTML = `<p class="eyebrow">Your song of the night</p><h2>🔥 ${esc(show.setlist[best[0]])}</h2><p class="muted">The artist will see which songs fans like you loved most.</p>`;
    $('topSong').classList.remove('hidden');
  }
  for (let k = 0; k < 5; k++) setTimeout(() => burst(innerWidth * (0.15 + 0.7 * Math.random()), innerHeight * 0.7, ['🤘', '🔥', '🎸', '✨'], 6), k * 180);
};

// Story card: "I reviewed <artist> at <venue>", drawn right after sending so the share tap is instant
let cardBlob = null;
async function prepareCard(fanNumber, topSong) {
  if (!window.HMShare || !show) return;
  try {
    cardBlob = await HMShare.make({ kicker: 'I was there', title: `I reviewed ${show.artist}`, sub: `at ${show.venue}`,
      note: [show.date, fanNumber ? `reviewer #${fanNumber}` : ''].filter(Boolean).join(' · '),
      stats: topSong ? [['My song of the night', `🔥 ${topSong}`]] : [],
      url: location.origin + location.pathname, cta: 'Were you there too? Scan and rate the show' });
    $('share').textContent = 'Share my story card';
  } catch { cardBlob = null; }
}
$('share').onclick = async () => {
  const url = location.origin + location.pathname;
  const text = show ? `I reviewed ${show.artist} at ${show.venue}. Were you there? Rate the show:` : 'Rate the show:';
  const how = await HMShare.share(cardBlob, { title: 'HypeMap Live', text, url, filename: 'hypemap-live-story.png' });
  if (how === 'downloaded') $('share').textContent = 'Story card saved ✓';
  if (how === 'copied') $('share').textContent = 'Link copied ✓';
};
