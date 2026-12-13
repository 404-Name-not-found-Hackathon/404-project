// Fan listening page (mobile first): blind, random-order listening with love / losing-me taps,
// then a vote. Sends one session per fan; the server ignores duplicates.
const $ = id => document.getElementById(id);
const testId = location.pathname.split('/').pop();
const audio = $('audio');
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let test, order = [], step = 0;
const events = [], reached = {}, ratings = {}, notes = [];
const CRITERIA = [
  { key: 'hook', label: 'Hook', emoji: '🪝', hint: 'Does it stick in your head?' },
  { key: 'vocals', label: 'Vocals', emoji: '🎤', hint: 'Voice, flow, delivery' },
  { key: 'production', label: 'Production', emoji: '🎛️', hint: 'Beat, mix, sound' },
  { key: 'vibe', label: 'Vibe', emoji: '✨', hint: 'Would you replay it?' },
];
let CRIT = CRITERIA; // what this preview asks fans to rate (the artist picks; [] = no rating step)
const NOTE_TAGS = [
  ['hook', '🪝 Hook'], ['beat-drop', '💥 Beat drop'], ['vocals', '🎤 Vocals'], ['chills', '🥶 Chills'], ['lyrics', '📝 Lyrics'],
  ['too-long', '🐌 Too long'], ['boring', '😴 Boring'], ['muddy-mix', '🌫️ Muddy mix'], ['repetitive', '🔁 Repetitive'],
];
let coachShown = false;
const lastTap = { love: 0, drop: 0 };
const peaks = {};            // version idx -> Float32Array of bar heights (0..1)
const BARS = 96;

// ---------- anonymous fan id (anti-spam) ----------
function getFanId() {
  try {
    let id = localStorage.getItem('hm_fan');
    if (!id || !/^[\w-]{8,64}$/.test(id)) {
      id = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
      localStorage.setItem('hm_fan', id);
    }
    return id;
  } catch { return null; } // storage blocked: the server falls back to its cookie
}
const fanId = getFanId();
const doneKey = `hm_done_${testId}`;

function show(id) {
  ['intro', 'player', 'rate', 'vote', 'thanks'].forEach(s => $(s).classList.toggle('hidden', s !== id));
  window.scrollTo(0, 0);
}
// "Back to HypeMap" after the review: logged-in listeners go to their feed
fetch('/api/me', { credentials: 'same-origin' }).then(r => r.json()).then(d => {
  if (d.user && d.user.role === 'listener') { $('homeBtn').href = '/feed'; $('homeBtn').textContent = '← Back to my feed'; }
}).catch(() => {});
function showAlreadyDone() {
  show('thanks');
  $('thanksTitle').textContent = 'Already counted 👌';
  $('thanksText').textContent = 'You already sent feedback for this track. Here is your review: the results go to the artist.';
  showReveal();
}

// ---------- load test ----------
fetch(`/api/tests/${testId}${fanId ? `?fan=${encodeURIComponent(fanId)}` : ""}`).then(r => r.json()).then(t => {
  if (t.error) return showState('missing');
  test = t;
  if (Array.isArray(t.criteria)) CRIT = CRITERIA.filter(c => t.criteria.includes(c.key));
  let done = t.alreadyVoted;
  try { done = done || localStorage.getItem(doneKey) === '1'; } catch {}
  if (done) return showAlreadyDone();
  document.title = `${t.artist} · “${t.title}” · HypeMap`;
  $('hTitle').textContent = `${t.artist} needs your ears`;
  $('hSub').textContent = `“${t.title}” isn't out yet. Help pick the final version.`;
  $('nCount').textContent = t.versions.length;
  $('social').textContent = '🔒 Only the artist sees the results';
  // blind + random order so position doesn't bias results
  order = t.versions.map(v => v.idx).sort(() => Math.random() - 0.5);
  $('dots').innerHTML = order.map(() => '<i></i>').join('');
  if (t.owned && t.listensLeft != null && !t.expired) $('social').textContent = `⏳ Only ${t.listensLeft} ${t.listensLeft === 1 ? 'listen' : 'listens'} left before it locks`;
  if (t.canListen === false) return showState(t.reason);
  $('start').disabled = false;
}).catch(() => showState('offline'));

// One clear screen per situation: a title, one sentence, one action. The "how it works" cards are hidden.
function showState(reason, msg) {
  const artist = test ? test.artist : 'The artist';
  const next = encodeURIComponent(location.pathname);
  const S = {
    missing: ['This link doesn’t work', 'Check the link you got from the artist. It may be missing a few characters.', 'Go to HypeMap', () => (location.href = '/')],
    offline: ['No connection', 'Check your internet, then try again.', 'Try again', () => location.reload()],
    'not-ready': ['Almost ready', `${artist} is still uploading this preview. Try again in a few minutes.`, 'Try again', () => location.reload()],
    login: ['Followers only', `${artist} shares this preview with followers. Log in and follow to listen.`, 'Log in to listen', () => (location.href = `/login?next=${next}`)],
    'not-following': ['Followers only', `Follow ${artist} to listen. It takes one tap.`, `Follow ${artist} and listen`, followAndListen],
    expired: ['This preview has expired', `${artist} only let the first fans hear it. Follow them so you’re early next time.`,
      test && test.artistId ? `Follow ${artist}` : 'Go to HypeMap', () => (location.href = test && test.artistId ? `/a/${test.artistId}` : '/')],
  };
  const [title, text, label, action] = S[reason] || S.missing;
  document.body.classList.add('state');
  $('hTitle').textContent = title; $('hSub').textContent = msg || text;
  $('start').textContent = label; $('start').disabled = false; $('start').onclick = action;
}
async function followAndListen() {
  $('start').disabled = true;
  try {
    const r = await fetch(`/api/artists/${encodeURIComponent(test.artistId)}/follow`, { method: 'POST', credentials: 'same-origin' });
    if (r.ok) return location.reload();
    const e = await r.json().catch(() => ({}));
    $('hSub').textContent = e.error || 'Could not follow. Try again.';
  } catch { $('hSub').textContent = 'No connection. Try again.'; }
  $('start').disabled = false;
}

// Previews with an owner (docs/accounts-spec.md): ask the server first. It counts the listen and hands out
// signed audio urls, or says the preview expired (410) / is for followers only (403).
$('start').onclick = async () => {
  if (window.HMMotion) HMMotion.glow.unlock(); // inside the tap, so the glow's audio context may start (iOS)
  if (test.owned) {
    $('start').disabled = true;
    let r;
    try { r = await fetch(`/api/tests/${testId}/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fanId }) }); } catch { r = null; }
    const res = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok) {
      if (r && r.status === 410) return showState('expired');
      if (r && r.status === 403) return showState(res.reason === 'login' ? 'login' : 'not-following');
      if (r && r.status === 409 && res.notReady) return showState('not-ready');
      $('hSub').textContent = 'No connection. Check your internet and try again.'; $('start').disabled = false; return;
    }
    res.audio.forEach((u, i) => { if (test.versions[i]) test.versions[i].audioUrl = u; });
  }
  show('player');
  load(0);
  order.forEach(v => loadPeaks(v)); // decode waveforms in the background
};

// ---------- waveform ----------
function fakePeaks(seed) {
  const a = new Float32Array(BARS); let x = seed * 9301 + 49297;
  for (let i = 0; i < BARS; i++) { x = (x * 9301 + 49297) % 233280; a[i] = 0.25 + 0.5 * (x / 233280) * (0.6 + 0.4 * Math.sin(i / 7)); }
  return a;
}
async function loadPeaks(v) {
  if (peaks[v] && !peaks[v].fake) return;
  peaks[v] = Object.assign(fakePeaks(v + 1), { fake: true });
  try {
    const url = test.versions[v].audioUrl; if (!url) return;
    const buf = await (await fetch(url)).arrayBuffer();
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Ctx(1, 44100, 44100);
    const decoded = await new Promise((res, rej) => { const p = ctx.decodeAudioData(buf, res, rej); if (p && p.then) p.then(res, rej); });
    const data = decoded.getChannelData(0), per = Math.floor(data.length / BARS) || 1, out = new Float32Array(BARS);
    let max = 0;
    for (let b = 0; b < BARS; b++) {
      let sum = 0; const s0 = b * per;
      for (let i = s0; i < s0 + per && i < data.length; i += 16) sum += data[i] * data[i];
      out[b] = Math.sqrt(sum / (per / 16)); max = Math.max(max, out[b]);
    }
    for (let b = 0; b < BARS; b++) out[b] = 0.12 + 0.88 * (max ? out[b] / max : 0);
    peaks[v] = out;
  } catch { /* keep the placeholder bars */ }
}

const cv = $('wave');
function drawWave() {
  if ($('player').classList.contains('hidden') || !test) return;
  const v = order[step], p = peaks[v] || fakePeaks(v + 1);
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const d = audio.duration || test.versions[v].duration || 1, prog = Math.min(1, audio.currentTime / d);
  const bw = W / BARS, mid = H / 2, now = performance.now();
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const grad = g.createLinearGradient(0, 0, W, 0); grad.addColorStop(0, '#ffd166'); grad.addColorStop(1, '#ff4d6d');
  for (let i = 0; i < BARS; i++) {
    const x = i * bw, played = (i + 0.5) / BARS <= prog;
    const near = Math.abs((i + 0.5) / BARS - prog) * BARS;
    const bump = !audio.paused && near < 3 ? (1 - near / 3) * 0.18 * (1 + Math.sin(now / 90 + i)) : 0;
    const h = Math.max(3, (p[i] + bump) * (H * 0.42));
    g.fillStyle = played ? grad : 'rgba(255,255,255,.16)';
    g.globalAlpha = p.fake ? 0.55 : 1;
    roundRect(g, x + bw * 0.18, mid - h, bw * 0.64, h * 2, Math.min(3, bw * 0.3));
  }
  g.globalAlpha = 1;
  // tap markers for this version
  for (const e of events) {
    if (e.v !== v) continue;
    const x = (e.t / d) * W, y = e.type === 'love' ? 6 : H - 6;
    g.fillStyle = css(`--${e.type}`); g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill();
  }
  for (const n of notes) {
    if (n.v !== v) continue;
    g.font = '15px system-ui'; g.textAlign = 'center'; g.fillText('💬', (n.t / d) * W, H - 2);
  }
  // playhead
  g.fillStyle = '#fff'; g.fillRect(prog * W - 1, mid - H * 0.45, 2, H * 0.9);
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); g.fill();
}
(function loop() { drawWave(); requestAnimationFrame(loop); })();

// ---------- playback ----------
function load(i) {
  step = i;
  const v = test.versions[order[i]];
  if (!v.audioUrl) {                       // a version with no audio can't be heard: skip it, never set src = null
    reached[order[i]] = 0;
    if (i < order.length - 1) return load(i + 1);
    return showVote();
  }
  const setTitle = () => {
    $('step').textContent = `Blind test · ${i + 1} of ${order.length}`;
    $('trackName').textContent = `Version ${i + 1}`;
  };
  // next version slides in (motion.js, #28); the first one just appears
  if (i > 0 && window.HMMotion) HMMotion.slide(document.querySelector('#player .track'), 1, setTitle, { announce: `Version ${i + 1} of ${order.length}` });
  else setTitle();
  [...$('dots').children].forEach((d, k) => { d.className = k < i ? 'done' : k === i ? 'on' : ''; });
  const last = i === order.length - 1;
  $('next').textContent = CRIT.length ? 'Rate it ⏭' : last ? 'Continue to vote ⏭' : 'Next version ⏭';
  $('dur').textContent = v.duration ? fmt(v.duration) : '–';
  updateCounts();
  reached[order[i]] = 0;
  audio.src = v.audioUrl; audio.currentTime = 0;
  play();
}
function play() {
  const p = audio.play();
  if (p && p.catch) p.then(() => setPaused(false)).catch(() => { setPaused(true); $('tapPlay').classList.remove('hidden'); });
  else setPaused(false);
}
function setPaused(paused) {
  $('pause').textContent = paused ? '▶' : '❚❚';
  $('pause').setAttribute('aria-label', paused ? 'Play' : 'Pause');
  $('love').classList.toggle('idle', paused); $('drop').classList.toggle('idle', paused);
}
$('tapPlayBtn').onclick = () => { $('tapPlay').classList.add('hidden'); play(); };
$('pause').onclick = () => { if (audio.paused) play(); else { audio.pause(); setPaused(true); } };

audio.ontimeupdate = () => {
  const v = order[step];
  reached[v] = Math.max(reached[v] || 0, audio.currentTime);
  $('time').textContent = fmt(audio.currentTime);
  if (isFinite(audio.duration)) $('dur').textContent = fmt(audio.duration);
};
audio.onplay = () => {
  setPaused(false); $('tapPlay').classList.add('hidden');
  if (!coachShown && step === 0) { coachShown = true; $('coach').classList.remove('hidden'); setTimeout(() => $('coach').classList.add('hidden'), 4500); }
};
audio.onpause = () => setPaused(true);
// Signed audio links expire after ~2 h. If a fan comes back to a paused tab, ask /start again
// (it hands fresh links to anyone who already started) and resume where they were.
let refreshing = false;
audio.addEventListener('error', async () => {
  if (!test || !test.owned || refreshing || $('player').classList.contains('hidden')) return;
  refreshing = true;
  const at = audio.currentTime, i = step;
  try {
    const r = await fetch(`/api/tests/${testId}/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fanId }) });
    if (r.ok) {
      const res = await r.json();
      res.audio.forEach((u, k) => { if (test.versions[k]) test.versions[k].audioUrl = u; });
      if (step === i) {
        audio.src = test.versions[order[i]].audioUrl;
        audio.addEventListener('loadedmetadata', () => { audio.currentTime = at; play(); }, { once: true });
      }
    }
  } catch {}
  setTimeout(() => { refreshing = false; }, 5000);
});
// breathing glow behind the waveform while the music plays (motion.js, #28)
if (window.HMMotion) HMMotion.glow.attach(audio, document.querySelector('#player .wave-wrap'));
audio.onended = () => { reached[order[step]] = audio.duration; next(); };

function updateCounts() {
  const v = order[step];
  $('cLove').textContent = `🔥 ${events.filter(e => e.v === v && e.type === 'love').length}`;
  $('cDrop').textContent = `💤 ${events.filter(e => e.v === v && e.type === 'drop').length}`;
  $('cNote').textContent = `💬 ${notes.filter(n => n.v === v).length}`;
}

// ---------- taps ----------
function tap(type, ev) {
  if ($('player').classList.contains('hidden')) return;
  const b = $(type);
  if (audio.paused) { b.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], 200); return; }
  const now = Date.now();
  if (now - lastTap[type] < 600) return; // one tap per 0.6s, so mashing doesn't skew data
  lastTap[type] = now;
  events.push({ v: order[step], t: audio.currentTime, type });
  // live: the artist's projector sees this tap right away (fire and forget; the finished review is the record)
  try { fetch(`/api/tests/${testId}/tap`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fanId, v: order[step], t: audio.currentTime, type }) }).catch(() => {}); } catch {}
  if (type === 'love') $('coach').classList.add('hidden');
  updateCounts();
  b.classList.add('pulse'); setTimeout(() => b.classList.remove('pulse'), 140);
  if (navigator.vibrate) navigator.vibrate(type === 'love' ? 18 : [8, 40, 8]);
  const r = b.getBoundingClientRect();
  burst(ev && ev.clientX ? ev.clientX : r.left + r.width / 2, ev && ev.clientY ? ev.clientY : r.top + r.height / 2,
    type === 'love' ? ['🔥', '❤️', '🔥', '✨'] : ['💤', '😴', '💤'], type === 'love' ? 7 : 4);
}
function burst(x, y, emojis, n) {
  for (let k = 0; k < n; k++) {
    const s = document.createElement('span');
    s.textContent = emojis[k % emojis.length];
    s.style.left = `${x}px`; s.style.top = `${y}px`;
    s.style.setProperty('--dx', `${(Math.random() - 0.5) * 160}px`);
    s.style.setProperty('--dy', `${120 + Math.random() * 160}px`);
    s.style.setProperty('--rot', `${(Math.random() - 0.5) * 80}deg`);
    s.style.animationDelay = `${k * 25}ms`;
    $('fx').appendChild(s);
    setTimeout(() => s.remove(), 1100);
  }
}
for (const type of ['love', 'drop']) {
  // pointerdown reacts instantly on phones (no click delay); click covers keyboard (Enter/Space)
  $(type).addEventListener('pointerdown', e => { e.preventDefault(); tap(type, e); });
  $(type).addEventListener('click', e => { if (e.detail === 0) tap(type); });
}
document.addEventListener('keydown', e => {
  if ($('player').classList.contains('hidden')) return;
  if (e.key === 'ArrowUp') { e.preventDefault(); tap('love'); }
  if (e.key === 'ArrowDown') { e.preventDefault(); tap('drop'); }
  if (e.key === 'ArrowRight') next();
  if (e.key === ' ') { e.preventDefault(); $('pause').click(); }
});

// ---------- vote ----------
function next() {
  audio.pause();
  closeSheet();
  if (!CRIT.length) return afterRate(); // the artist asked for no ratings
  showRate();
}
// Skip: bored of this version -> straight to the next one, no rating. Where they left still counts as a drop-off.
function skipVersion() {
  audio.pause();
  closeSheet();
  delete ratings[order[step]];
  afterRate();
}

// ---------- rating after each version ----------
function showRate() {
  const v = order[step], last = step === order.length - 1;
  show('rate');
  $('rateStep').textContent = `Version ${step + 1} of ${order.length}`;
  $('rateTitle').textContent = `How was Version ${step + 1}?`;
  $('rateNext').textContent = last ? 'Continue to vote' : 'Next version ⏭';
  const cur = ratings[v] || {};
  $('rateRows').innerHTML = CRIT.map(c => `
    <div class="rate-row${cur[c.key] ? ' done' : ''}" data-c="${c.key}">
      <div class="rate-label"><b>${c.emoji} ${c.label}</b><small>${c.hint}</small></div>
      <div class="rs" role="slider" tabindex="0" aria-label="${c.label}" aria-valuemin="1" aria-valuemax="5">
        <div class="rs-track"><i class="rs-fill"></i></div>
        <div class="rs-stops" aria-hidden="true">${[1, 2, 3, 4, 5].map(k => `<span data-k="${k}"><i></i><b>${k}</b></span>`).join('')}</div>
        <span class="rs-thumb" aria-hidden="true"><em></em></span>
      </div>
      <p class="rs-word" aria-hidden="true">Tap or slide</p>
    </div>`).join('');
  $('rateRows').querySelectorAll('.rate-row').forEach(row => paintRate(row, cur[row.dataset.c] || 0, false));
  $('rateNext').disabled = Object.keys(cur).length < CRIT.length;
}
// The rating slider: tap anywhere on the track or slide along it; it snaps to 1–5. Arrow keys, Home/End work too.
const RATE_FACE = ['', '😴', '😐', '🙂', '😍', '🔥'], RATE_WORD = ['', 'Meh', 'So-so', 'Good', 'Great', 'Fire'];
function paintRate(row, k, pop) {
  const rs = row.querySelector('.rs'), pct = k ? (k - 1) / 4 * 100 : 0;
  rs.style.setProperty('--rs-p', `${pct}%`);
  rs.dataset.k = String(k);
  rs.setAttribute('aria-valuenow', String(k || 0));
  rs.setAttribute('aria-valuetext', k ? `${k} of 5, ${RATE_WORD[k]}` : 'Not rated');
  row.querySelector('.rs-thumb em').textContent = RATE_FACE[k] || '';
  row.querySelector('.rs-word').textContent = k ? `${RATE_FACE[k]} ${RATE_WORD[k]}` : 'Tap or slide';
  row.querySelectorAll('.rs-stops span').forEach(s => s.classList.toggle('on', +s.dataset.k <= k));
  if (pop && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const t = row.querySelector('.rs-thumb'); t.classList.remove('pop'); void t.offsetWidth; t.classList.add('pop');
  }
}
function setRate(row, k) {
  k = Math.max(1, Math.min(5, k));
  const v = order[step], key = row.dataset.c;
  ratings[v] = ratings[v] || {};
  if (ratings[v][key] === k) return;
  ratings[v][key] = k;
  row.classList.add('done');
  paintRate(row, k, true);
  if (navigator.vibrate) navigator.vibrate(8);
  $('rateNext').disabled = Object.keys(ratings[v]).length < CRIT.length;
}
const rateAt = (rs, x) => { const r = rs.querySelector('.rs-track').getBoundingClientRect(); return 1 + Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * 4); };
$('rateRows').addEventListener('pointerdown', e => {
  const rs = e.target.closest('.rs'); if (!rs) return;
  e.preventDefault(); rs.focus({ preventScroll: true });
  const row = rs.closest('.rate-row');
  rs.setPointerCapture(e.pointerId); rs.classList.add('drag');
  setRate(row, rateAt(rs, e.clientX));
  const move = ev => setRate(row, rateAt(rs, ev.clientX));
  const up = () => { rs.classList.remove('drag'); rs.removeEventListener('pointermove', move); rs.removeEventListener('pointerup', up); rs.removeEventListener('pointercancel', up); };
  rs.addEventListener('pointermove', move); rs.addEventListener('pointerup', up); rs.addEventListener('pointercancel', up);
});
$('rateRows').addEventListener('keydown', e => {
  const rs = e.target.closest('.rs'); if (!rs) return;
  const k = +rs.dataset.k || 0, map = { ArrowRight: k + 1 || 3, ArrowUp: k + 1 || 3, ArrowLeft: k - 1 || 3, ArrowDown: k - 1 || 3, Home: 1, End: 5 };
  if (!(e.key in map)) return;
  e.preventDefault(); setRate(rs.closest('.rate-row'), map[e.key]);
});
function afterRate() {
  if (step < order.length - 1) { show('player'); return load(step + 1); }
  showVote();
}
$('rateNext').onclick = afterRate;
$('rateSkip').onclick = () => { delete ratings[order[step]]; afterRate(); };

// ---------- comment pinned to a second ----------
let draft = null;
function openSheet() {
  if ($('player').classList.contains('hidden')) return;
  draft = { v: order[step], t: audio.currentTime, tag: null };
  $('noteAt').textContent = fmt(draft.t);
  $('noteChips').innerHTML = NOTE_TAGS.map(([k, l]) => `<button data-tag="${k}">${l}</button>`).join('');
  $('noteText').value = ''; $('noteSave').disabled = true;
  $('sheet').classList.remove('hidden'); $('sheetBg').classList.remove('hidden');
}
function closeSheet() { $('sheet').classList.add('hidden'); $('sheetBg').classList.add('hidden'); draft = null; }
const canSave = () => { $('noteSave').disabled = !(draft && (draft.tag || $('noteText').value.trim())); };
$('noteBtn').onclick = openSheet;
$('noteCancel').onclick = closeSheet;
$('sheetBg').onclick = closeSheet;
$('noteText').oninput = canSave;
$('noteText').onkeydown = e => { if (e.key === 'Enter' && !$('noteSave').disabled) $('noteSave').click(); };
$('noteChips').onclick = e => {
  const b = e.target.closest('button'); if (!b || !draft) return;
  draft.tag = draft.tag === b.dataset.tag ? null : b.dataset.tag;
  [...$('noteChips').children].forEach(c => c.classList.toggle('sel', c.dataset.tag === draft.tag));
  canSave();
};
$('noteSave').onclick = () => {
  if (!draft) return;
  notes.push({ v: draft.v, t: draft.t, tag: draft.tag, text: $('noteText').value.trim().slice(0, 140) });
  closeSheet(); updateCounts();
  const r = $('noteBtn').getBoundingClientRect();
  burst(r.left + r.width / 2, r.top, ['📌', '💬'], 4);
};

// ---------- ranking (#22): every version in order, best first ----------
// Starts from the fan's own signals (their ratings, then love minus drop taps), so often they just confirm.
let ranking = [];
function score(v) {
  const r = ratings[v], avg = r ? Object.values(r).reduce((a, b) => a + b, 0) / Object.values(r).length : 0;
  const taps = events.filter(e => e.v === v && e.type === 'love').length - events.filter(e => e.v === v && e.type === 'drop').length;
  return avg * 10 + taps + (reached[v] || 0) / 1000;
}
function showVote() {
  show('vote');
  const two = order.length === 2;
  $('question').textContent = two ? 'Which one should come out?' : test.question || 'Which version should come out?';
  $('rankHint').textContent = two ? 'Your favourite on top. Tap ▲ ▼ to swap.' : 'Put them in order: your favourite on top. Use ▲ ▼ or drag.';
  ranking = [...order].sort((a, b) => score(b) - score(a));
  renderRanking();
}
const PLACES = ['1st', '2nd', '3rd'];
function renderRanking(moved) {
  const list = $('choices');
  const before = new Map([...list.children].map(li => [li.dataset.v, li.getBoundingClientRect().top]));   // FLIP: First
  list.innerHTML = ranking.map((v, pos) => {
    const heardAs = `Version ${order.indexOf(v) + 1}`;
    const love = events.filter(e => e.v === v && e.type === 'love').length, drop = events.filter(e => e.v === v && e.type === 'drop').length;
    const r = ratings[v], avg = r ? (Object.values(r).reduce((a, b) => a + b, 0) / Object.values(r).length).toFixed(1) : null;
    return `<li class="ritem${pos === 0 ? ' top' : ''}${String(v) === String(moved) ? ' moved' : ''}" data-v="${v}" draggable="true">
      <span class="rplace" aria-hidden="true">${PLACES[pos]}</span>
      <span class="rname"><b>${heardAs}</b><span class="meta">${avg ? `⭐ ${avg} · ` : ''}🔥 ${love} · 💤 ${drop}</span></span>
      <span class="rmove">
        <button type="button" class="rbtn" data-dir="-1" ${pos === 0 ? 'disabled' : ''} aria-label="Move ${heardAs} up">▲</button>
        <button type="button" class="rbtn" data-dir="1" ${pos === ranking.length - 1 ? 'disabled' : ''} aria-label="Move ${heardAs} down">▼</button>
      </span></li>`;
  }).join('');
  if (!reduced()) for (const li of list.children) {                                                      // FLIP: Last, Invert, Play
    const old = before.get(li.dataset.v); if (old == null) continue;
    const dy = old - li.getBoundingClientRect().top; if (!dy) continue;
    li.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
  $('submit').textContent = `Send my ranking`;
}
function move(v, dir) {
  const i = ranking.indexOf(v), j = i + dir;
  if (j < 0 || j >= ranking.length) return;
  [ranking[i], ranking[j]] = [ranking[j], ranking[i]];
  renderRanking(v);
  const btn = $('choices').querySelector(`[data-v="${v}"] [data-dir="${dir}"]`) || $('choices').querySelector(`[data-v="${v}"] .rbtn:not([disabled])`);
  if (btn) btn.focus();
  if (navigator.vibrate) navigator.vibrate(8);
}
$('choices').onclick = e => {
  const b = e.target.closest('.rbtn'); if (!b || b.disabled) return;
  move(+b.closest('.ritem').dataset.v, +b.dataset.dir);
};
// drag to reorder (mouse / desktop); phones use the arrows, which are easier with a thumb
let dragV = null;
$('choices').addEventListener('dragstart', e => { const li = e.target.closest('.ritem'); if (!li) return; dragV = +li.dataset.v; li.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
$('choices').addEventListener('dragend', () => { dragV = null; $('choices').querySelectorAll('.dragging').forEach(x => x.classList.remove('dragging')); });
$('choices').addEventListener('dragover', e => {
  if (dragV == null) return; e.preventDefault();
  const li = e.target.closest('.ritem'); if (!li || +li.dataset.v === dragV) return;
  const to = ranking.indexOf(+li.dataset.v), from = ranking.indexOf(dragV);
  ranking.splice(from, 1); ranking.splice(to, 0, dragV); renderRanking(dragV);
});
$('next').onclick = next;
$('skipV').onclick = skipVersion;

$('submit').onclick = async () => {
  $('submit').disabled = true; $('submit').setAttribute('aria-busy', 'true'); $('submit').textContent = 'Sending…'; $('msg').textContent = '';
  let r;
  try {
    r = await fetch(`/api/tests/${testId}/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events, reached, ranking, favorite: ranking[0], fanId, ratings, notes }) });
  } catch { r = null; }
  if (r && r.status === 409) { try { localStorage.setItem(doneKey, '1'); } catch {} return showAlreadyDone(); }
  $('submit').removeAttribute('aria-busy');
  if (!r || !r.ok) { $('msg').textContent = 'Could not send. Check your connection and try again.'; $('submit').disabled = false; $('submit').textContent = 'Try again'; return; }
  try { localStorage.setItem(doneKey, '1'); } catch {}
  const res = await r.json().catch(() => ({}));
  show('thanks');
  HMPoints.show($('ptsBox'), res.points); // "+N points" and the way to a free ticket
  const W = innerWidth;
  for (let k = 0; k < 5; k++) setTimeout(() => burst(W * (0.15 + 0.7 * Math.random()), innerHeight * 0.75, ['🔥', '✨', '🎶', '❤️'], 6), k * 180);
  showReveal(true);
};

// ---------- after voting: the reveal ----------
// Cards flip from "Version 2" to the artist's name for it, then the fan's own order and how they listened.
// No vote shares or crowd ranking: the statistics are only for the artist. Motion: transform/opacity only.
const esc = x => String(x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let shareBlob = null, reveal = null;

async function showReveal(fresh = false) {
  let r;
  try { r = await (await fetch(`/api/tests/${testId}/reveal?fan=${encodeURIComponent(fanId || '')}`)).json(); } catch { return; }
  if (!r || r.error) return;
  reveal = r;
  const name = v => (r.versions[v] || {}).label || `Version ${v + 1}`;
  const heardAs = v => { const i = order.indexOf(v); return i >= 0 ? `Version ${i + 1}` : `Version ${v + 1}`; };

  // 1. flip cards, in the order the fan heard them
  const heard = order.length ? order : r.versions.map(v => v.idx);
  const mine = r.myRanking || [];
  $('flips').innerHTML = heard.map((v, i) => {
    const place = mine.indexOf(v);
    const meta = place > 0 ? `Your #${place + 1}` : ''; // #1 is already marked on the card
    return `<div class="flip ${v === r.myPick ? 'mine' : ''}" style="--i:${i}">
      <div class="flip-inner">
        <div class="face front"><span class="muted small">You heard</span><b>${esc(heardAs(v))}</b></div>
        <div class="face back"><span class="muted small">${esc(heardAs(v))} was</span><b>${esc(name(v))}</b>${meta ? `<span class="small">${meta}</span>` : ''}</div>
      </div></div>`;
  }).join('');

  // 2. the fan's own order
  $('ordersTitle').textContent = mine.length > 1 ? 'Your order' : 'Your pick';
  $('orders').innerHTML = `<div class="ocol solo">${mine.map((v, i) => `<div class="oitem"><span class="place">${i + 1}</span><span>${esc(name(v))}</span></div>`).join('')}</div>`;
  $('revealNote').textContent = 'The names are the artist\'s working titles. How everyone voted stays with the artist.';
  $('callout').innerHTML = '🔒 Sent to the artist';
  $('callout').className = 'callout hit';

  // 3. how they listened, last
  const m = r.mine || {}, bits = [m.loves ? `🔥 ${m.loves} love tap${m.loves === 1 ? '' : 's'}` : '', m.notes ? `📝 ${m.notes} note${m.notes === 1 ? '' : 's'}` : ''].filter(Boolean);
  if ((r.traits && r.traits.length) || bits.length) {
    $('badgeCard').innerHTML = `<p class="eyebrow">How you listened</p>${bits.length ? `<p class="muted">${bits.join(' · ')}</p>` : ''}
      ${r.traits && r.traits.length ? `<div class="traits">${r.traits.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}`;
  } else $('badgeCard').classList.add('hidden');

  $('reveal').classList.remove('hidden');
  requestAnimationFrame(() => {
    const step = reduced() ? 0 : 150, flipDone = reduced() ? 0 : 500 + step * (heard.length - 1);
    [...$('flips').children].forEach((f, i) => setTimeout(() => f.classList.add('on'), (reduced() ? 0 : 250) + i * step));
    setTimeout(() => {
      $('orders').classList.add('on');
      $('callout').classList.add('on');
      if (fresh) { HMShare.confetti(); if (navigator.vibrate) navigator.vibrate([20, 40, 20]); }
    }, flipDone + (reduced() ? 0 : 250));
    setTimeout(() => $('badgeCard').classList.add('on'), flipDone + (reduced() ? 0 : 650));
  });
  prepareShareCard();
}

// The story card is drawn as soon as the reveal is shown, so the share tap opens the share sheet at once.
async function prepareShareCard() {
  if (!test || !window.HMShare) return;
  const r = reveal || {}, top = r.myPick != null && r.versions && r.versions[r.myPick];
  try {
    shareBlob = await HMShare.make({
      kicker: 'I heard it before release', title: test.title, sub: `by ${test.artist}`,
      note: '',
      stats: [top && ['My #1', top.label]].filter(Boolean),
      url: location.origin + location.pathname,
    });
  } catch { shareBlob = null; }
  $('share').textContent = shareBlob ? 'Share my story card' : 'Share with a friend';
}

// ---------- share ----------
$('share').onclick = async () => {
  const url = location.origin + location.pathname;
  const text = test ? `I heard ${test.title} by ${test.artist} before release. Help pick the final version:` : 'Help pick the final version of an unreleased track:';
  const how = await HMShare.share(shareBlob, { title: 'HypeMap', text, url, filename: 'hypemap-story.png' });
  if (how === 'downloaded') $('share').textContent = 'Story card saved ✓';
  if (how === 'copied') $('share').textContent = 'Link copied ✓';
};
