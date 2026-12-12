// Fan listening page (mobile first): blind, random-order listening with love / losing-me taps,
// then a vote. Sends one session per fan; the server ignores duplicates.
const $ = id => document.getElementById(id);
const testId = location.pathname.split('/').pop();
const audio = $('audio');
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let test, order = [], step = 0, favorite = null;
const events = [], reached = {};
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
  ['intro', 'player', 'vote', 'thanks'].forEach(s => $(s).classList.toggle('hidden', s !== id));
  window.scrollTo(0, 0);
}
function showAlreadyDone() {
  show('thanks');
  $('thanksTitle').textContent = 'Already counted 👌';
  $('thanksText').textContent = 'You already sent feedback for this track. Thanks for helping the artist!';
}

// ---------- load test ----------
fetch(`/api/tests/${testId}`).then(r => r.json()).then(t => {
  if (t.error) { $('hTitle').textContent = 'This test does not exist.'; $('hSub').textContent = 'Check the link you got from the artist.'; return; }
  test = t;
  let done = t.alreadyVoted;
  try { done = done || localStorage.getItem(doneKey) === '1'; } catch {}
  if (done) return showAlreadyDone();
  document.title = `${t.artist} · “${t.title}” · HypeMap`;
  $('hTitle').textContent = `${t.artist} needs your ears`;
  $('hSub').textContent = `“${t.title}” isn't out yet. Help pick the final version.`;
  $('nCount').textContent = t.versions.length;
  $('social').textContent = t.fans > 0 ? `🔥 ${t.fans} ${t.fans === 1 ? 'fan has' : 'fans have'} already listened` : '✨ Be one of the very first to hear it';
  // blind + random order so position doesn't bias results
  order = t.versions.map(v => v.idx).sort(() => Math.random() - 0.5);
  $('dots').innerHTML = order.map(() => '<i></i>').join('');
  $('start').disabled = false;
}).catch(() => { $('hTitle').textContent = 'No connection'; $('hSub').textContent = 'Check your internet and reload the page.'; });

$('start').onclick = () => {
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
  $('step').textContent = `Blind test · ${i + 1} of ${order.length}`;
  $('trackName').textContent = `Version ${i + 1}`;
  [...$('dots').children].forEach((d, k) => { d.className = k < i ? 'done' : k === i ? 'on' : ''; });
  $('next').textContent = i === order.length - 1 ? 'Finish & vote ✓' : 'Next version ⏭';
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
audio.onplay = () => { setPaused(false); $('tapPlay').classList.add('hidden'); };
audio.onpause = () => setPaused(true);
audio.onended = () => { reached[order[step]] = audio.duration; next(); };

function updateCounts() {
  const v = order[step];
  $('cLove').textContent = `🔥 ${events.filter(e => e.v === v && e.type === 'love').length}`;
  $('cDrop').textContent = `💤 ${events.filter(e => e.v === v && e.type === 'drop').length}`;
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
  if (step < order.length - 1) return load(step + 1);
  show('vote');
  $('question').textContent = test.question;
  $('choices').innerHTML = order.map((v, i) => {
    const love = events.filter(e => e.v === v && e.type === 'love').length, drop = events.filter(e => e.v === v && e.type === 'drop').length;
    const heard = reached[v] ? fmt(reached[v]) : '0:00';
    return `<button data-v="${v}"><span><b>Version ${i + 1}</b><span class="meta">🔥 ${love} · 💤 ${drop} · heard ${heard}</span></span><span class="check"></span></button>`;
  }).join('');
}
$('next').onclick = next;

$('choices').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  favorite = +b.dataset.v;
  [...$('choices').children].forEach(c => { c.classList.toggle('sel', c === b); c.querySelector('.check').textContent = c === b ? '✓' : ''; });
  $('submit').disabled = false; $('submit').textContent = 'Send my feedback';
  if (navigator.vibrate) navigator.vibrate(10);
};

$('submit').onclick = async () => {
  $('submit').disabled = true; $('submit').textContent = 'Sending…'; $('msg').textContent = '';
  let r;
  try {
    r = await fetch(`/api/tests/${testId}/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events, reached, favorite, fanId }) });
  } catch { r = null; }
  if (r && r.status === 409) { try { localStorage.setItem(doneKey, '1'); } catch {} return showAlreadyDone(); }
  if (!r || !r.ok) { $('msg').textContent = 'Could not send. Check your connection and try again.'; $('submit').disabled = false; $('submit').textContent = 'Try again'; return; }
  try { localStorage.setItem(doneKey, '1'); } catch {}
  const res = await r.json().catch(() => ({}));
  show('thanks');
  if (res.fanNumber) {
    $('rank').innerHTML = `You're fan <b>#${res.fanNumber}</b> to hear this track`;
    $('rank').classList.remove('hidden');
  }
  const W = innerWidth;
  for (let k = 0; k < 5; k++) setTimeout(() => burst(W * (0.15 + 0.7 * Math.random()), innerHeight * 0.75, ['🔥', '✨', '🎶', '❤️'], 6), k * 180);
};

// ---------- share ----------
$('share').onclick = async () => {
  const url = location.origin + location.pathname;
  const text = test ? `${test.artist} has an unreleased track and needs fans to pick the final version. Takes 2 min:` : 'Help pick the final version of an unreleased track:';
  if (navigator.share) { try { await navigator.share({ title: 'HypeMap', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(`${text} ${url}`); $('share').textContent = 'Link copied ✓'; }
  catch { prompt('Copy this link:', url); }
};
