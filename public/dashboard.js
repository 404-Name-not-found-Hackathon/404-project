const $ = id => document.getElementById(id);
const testId = location.pathname.split('/').pop();
const key = new URLSearchParams(location.search).get('key') || '';
const q = `key=${encodeURIComponent(key)}${new URLSearchParams(location.search).get('all') === '1' ? '&all=1' : ''}${(() => { const w = new URLSearchParams(location.search).get('who'); return w ? `&who=${encodeURIComponent(w)}` : ''; })()}`; // all=1: include reviews we don't trust; who=: one kind of listener (audience.js)
const audio = $('audio');
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const VCOLORS = ['#c084fc', '#34d399', '#fb923c'];
const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));

$('fanLink').value = `${location.origin}/t/${testId}`;
$('copy').onclick = () => { navigator.clipboard.writeText($('fanLink').value); $('copy').textContent = 'Copied'; };

let data, playing = null, lastSessions = null, firstDraw = true;

// ---------- data ----------
// One request at a time: a burst of live updates can't let an older answer overwrite a newer one.
let busy = false, again = false;
async function refresh() {
  if (busy) { again = true; return; }
  busy = true;
  try { return await fetchResults(); }
  finally { busy = false; if (again) { again = false; refresh(); } }
}
async function fetchResults() {
  let r, d;
  try { r = await fetch(`/api/tests/${testId}/results?${q}`); d = await r.json(); } catch { return; }
  if (!r.ok) {
    // statistics are only for the artist: 401 = not logged in, 403 = logged in as someone else (a fan)
    const locked = r.status === 401 || r.status === 403, next = encodeURIComponent(location.pathname + location.search);
    $('title').textContent = locked ? 'Only the artist can see this' : 'Dashboard not found';
    $('sub').textContent = ''; $('eyebrow').textContent = 'Artist dashboard';
    if (locked) $('notFound').innerHTML = r.status === 401
      ? `<h2>Log in as the artist</h2><p class="muted">The statistics of a preview are private to the artist who made it. <a href="/login?next=${next}">Log in</a> with that account to see them.</p>`
      : `<h2>These statistics are private</h2><p class="muted">Only the artist who made this preview can see how fans voted. Your own review is on the track’s page.</p>`;
    $('notFound').classList.remove('hidden'); $('dashMain').classList.add('hidden');
    return false;
  }
  $('dashMain').classList.remove('hidden');
  const isNew = lastSessions != null && d.sessions > lastSessions;
  const changed = d.sessions !== lastSessions;
  lastSessions = d.sessions; data = d; render();
  emit('hm:data', data);
  if (isNew) { toast('🎧 A new fan just finished listening'); bump($('sFans')); }
  if (changed) loadNotes(false);
  return true;
}

async function loadNotes(force) {
  if (!data || !data.sessions) return;
  $('aiRefresh').disabled = true;
  if (force || !$('notes').children.length || $('notes').querySelector('.muted'))
    $('notes').innerHTML = '<p class="muted">Listening to your fans…</p>';
  try {
    const r = await fetch(`/api/tests/${testId}/ai?${q}${force ? '&refresh=1' : ''}`);
    const d = await r.json();
    $('aiSource').textContent = d.source === 'ai' ? 'by Claude' : 'auto';
    $('notes').innerHTML = d.notes.length ? d.notes.map((n, i) => `
      <div class="note in" style="animation-delay:${i * 80}ms"><span class="num">${i + 1}</span><div><b>${esc(n.title)}</b><p>${esc(n.detail)}</p></div></div>`).join('')
      : '<p class="muted">Waiting for the first fans…</p>';
  } catch { $('notes').innerHTML = '<p class="muted">Could not load notes.</p>'; }
  $('aiRefresh').disabled = false;
}
$('aiRefresh').onclick = () => loadNotes(true);

// ---------- live updates: ONE stream for the whole page (stats.js and present.js listen to 'hm:update') ----------
// Bursts of fans (e.g. the jury all voting at once) become one refresh every 300 ms at most.
let updT = null;
function onUpdate() {
  if (updT) return;
  updT = setTimeout(() => { updT = null; refresh(); loadLimit(); emit('hm:update'); }, 300);
}
function connectLive() {
  if (!window.EventSource) return setInterval(() => audio.paused && onUpdate(), 6000);
  const es = new EventSource(`/api/tests/${testId}/stream?${q}`);
  es.addEventListener('update', onUpdate);
  es.addEventListener('tap', e => { try { emit('hm:tap', JSON.parse(e.data)); } catch {} }); // live taps (dash-live.js)
  es.onopen = () => $('live').classList.remove('hidden');
  es.onerror = () => $('live').classList.add('hidden');
}

// ---------- render ----------
let fxDone = false;
function render() {
  const { test, versions } = data;
  // Watermelon-style effects (fx.js), once: tiles and panels rise in; light follows the pointer on every card
  if (!fxDone && window.HMFx) {
    fxDone = true;
    requestAnimationFrame(() => HMFx.reveal('#overview .stat, #overview .panel, #versions .panel', { stagger: 70 }));
    HMFx.auto('#overview .stat', 'spotlight');
  }
  $('title').textContent = `“${test.title}”`;
  $('sub').textContent = `${test.artist} · ${versions.length} versions`;
  countTo($('sFans'), data.sessions);
  $('sWinner').textContent = data.winner != null ? versions[data.winner].label : '–';
  countTo($('sLove'), versions.reduce((a, v) => a + v.loveTotal, 0));
  countTo($('sDrop'), versions.reduce((a, v) => a + v.dropTotal, 0));
  $('insights').innerHTML = data.insights.length
    ? data.insights.map(i => `<li>${esc(i)}</li>`).join('') : '<li class="muted">Waiting for the first fans…</li>';
  updateFindCount();

  $('votes').innerHTML = versions.map(v => {
    const pct = data.totalVotes ? Math.round(100 * v.votes / data.totalVotes) : 0;
    return `<div class="vote"><span><i style="background:${VCOLORS[v.idx]}"></i>${esc(v.label)}${v.idx === data.winner ? ' 🏆' : ''}</span>
      <div class="vbar"><div style="width:${pct}%;background:${VCOLORS[v.idx]}"></div></div><b>${pct}%</b></div>`;
  }).join('');

  $('charts').innerHTML = versions.map(v => `
    <div class="panel">
      <div class="vhead">
        <h2><i class="sw" style="background:${VCOLORS[v.idx]}"></i>${esc(v.label)}${v.idx === data.winner ? '<span class="badge">WINNER</span>' : ''}</h2>
        <span class="muted small">${v.listeners} listeners · ${v.votes} votes · ${Math.round(v.completion * 100)}% avg. listened</span>
      </div>
      <canvas class="chart" data-v="${v.idx}"></canvas>
      <div class="legend">
        <span><i style="background:var(--love)"></i>Love taps</span>
        <span><i style="background:var(--drop)"></i>Losing-me taps</span>
        <span><i style="background:var(--accent)"></i>Still listening</span>
        <span><i style="background:rgba(255,209,102,.18)"></i>Best clip${v.bestClip ? ` ${fmt(v.bestClip.start)}–${fmt(v.bestClip.end)}` : ''}</span>
        <span><i style="background:rgba(77,171,255,.15)"></i>Drop zones</span>
      </div>
      ${v.bestClip ? `<p style="margin:12px 0 0; display:flex; gap:10px; flex-wrap:wrap">
        <button class="ghost" data-clip="${v.idx}">▶ Play best clip</button>
        <button class="ghost" data-download="${v.idx}">⬇ Download clip for TikTok (.wav)</button></p>` : ''}
    </div>`).join('');
  animateCharts();
}


// First render: charts grow in (bars from the midline, lines drawn left to right). Later renders: instant.
function animateCharts() {
  const all = () => { drawCompare(1); document.querySelectorAll('canvas.chart[data-v]').forEach(cv => draw(cv, 1)); };
  if (!firstDraw || REDUCED) { firstDraw = false; return requestAnimationFrame(all); }
  firstDraw = false;
  const t0 = performance.now(), D = 700;
  const step = now => {
    const p = Math.min(1, (now - t0) / D);
    drawCompare(p); document.querySelectorAll('canvas.chart[data-v]').forEach(cv => draw(cv, p));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
const ease = t => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);

// Numbers count up to their new value instead of jumping.
function countTo(el, to) {
  const from = +el.dataset.v || 0; el.dataset.v = to;
  if (REDUCED || from === to) { el.textContent = to; return; }
  const t0 = performance.now(), D = Math.min(600, 200 + Math.abs(to - from) * 8);
  const step = now => { const p = ease((now - t0) / D); el.textContent = Math.round(from + (to - from) * p); if (p < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function updateFindCount() {
  const n = document.querySelectorAll('#insights li:not(.muted), #statFindings li:not(.muted)').length;
  $('findCount').textContent = n ? `(${n})` : '';
}
document.addEventListener('hm:stats', updateFindCount);

function setupCanvas(cv) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
  return { g, W, H };
}

// Charts (see also charts.js for hover, scrubbing, selection and the keyboard).
// window.HMChart.hidden: versions switched off in the comparison chart.
window.HMChart = window.HMChart || { hidden: new Set() };
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };
function smoothPath(g, pts) { // a soft curve through the points (midpoint quadratic segments)
  if (!pts.length) return;
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) { const xc = (pts[i][0] + pts[i + 1][0]) / 2, yc = (pts[i][1] + pts[i + 1][1]) / 2; g.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc); }
  if (pts.length > 1) g.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
}
function axisTime(g, n, x0, W, H) {
  const stepS = n > 240 ? 60 : n > 90 ? 30 : n > 30 ? 10 : 5;
  g.font = '11px "Instrument Sans Variable", system-ui'; g.fillStyle = 'rgba(200,196,220,.55)';
  for (let s = 0; s <= n; s += stepS) {
    const x = x0 + (s / n) * (W - x0);
    g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(x, 0, 1, H - 18);
    g.fillStyle = 'rgba(200,196,220,.55)'; g.fillText(fmt(s), Math.min(x + 3, W - 28), H - 4);
  }
}

function drawCompare(prog = 1) {
  const cv = $('compare'); const { g, W, H } = setupCanvas(cv);
  const maxDur = Math.max(1, ...data.versions.map(v => v.duration || v.retention.length));
  const pad = { l: 38, b: 20, t: 10 }, ph = H - pad.t - pad.b;
  g.font = '11px "Instrument Sans Variable", system-ui';
  for (const p of [0, 0.25, 0.5, 0.75, 1]) {
    const y = pad.t + (1 - p) * ph;
    g.fillStyle = p % 0.5 === 0 ? 'rgba(255,255,255,.08)' : 'rgba(255,255,255,.04)'; g.fillRect(pad.l, y, W - pad.l, 1);
    if (p % 0.5 === 0) { g.fillStyle = 'rgba(200,196,220,.55)'; g.fillText(`${p * 100}%`, 2, y + 4); }
  }
  axisTime(g, maxDur, pad.l, W, H);
  const order = data.versions.slice().sort((a, b) => (a.idx === data.winner) - (b.idx === data.winner)); // winner on top
  for (const v of order) {
    if (!v.listeners || HMChart.hidden.has(v.idx)) continue;
    const upto = Math.max(2, Math.ceil(v.retention.length * ease(prog)));
    const pts = v.retention.slice(0, upto).map((r, i) => [pad.l + ((i + 0.5) / maxDur) * (W - pad.l), pad.t + (1 - r) * ph]);
    const grad = g.createLinearGradient(0, pad.t, 0, H - pad.b);
    grad.addColorStop(0, rgba(VCOLORS[v.idx], v.idx === data.winner ? 0.28 : 0.12)); grad.addColorStop(1, rgba(VCOLORS[v.idx], 0));
    g.beginPath(); smoothPath(g, pts); g.lineTo(pts[pts.length - 1][0], H - pad.b); g.lineTo(pts[0][0], H - pad.b); g.closePath(); g.fillStyle = grad; g.fill();
    g.save(); g.shadowColor = VCOLORS[v.idx]; g.shadowBlur = v.idx === data.winner ? 14 : 6;
    g.strokeStyle = VCOLORS[v.idx]; g.lineWidth = v.idx === data.winner ? 3 : 2; g.lineJoin = 'round'; g.lineCap = 'round';
    g.beginPath(); smoothPath(g, pts); g.stroke(); g.restore();
    const last = pts[pts.length - 1]; g.fillStyle = VCOLORS[v.idx]; g.beginPath(); g.arc(last[0], last[1], 3.5, 0, Math.PI * 2); g.fill();
  }
}

function draw(cv, prog = 1) {
  const v = data.versions[+cv.dataset.v];
  const { g, W, H } = setupCanvas(cv);
  const n = v.love.length, bw = W / n, mid = H * 0.56, base = H - 20;
  const maxTap = Math.max(1, ...v.love, ...v.drop);
  // zones: drop zones (blue, hatched) and the best clip (gold glow), labelled
  for (const z of v.dropZones) {
    const x = z.start * bw, w = (z.end - z.start) * bw;
    g.fillStyle = 'rgba(77,171,255,.10)'; g.fillRect(x, 0, w, base);
    g.save(); g.beginPath(); g.rect(x, 0, w, base); g.clip(); g.strokeStyle = 'rgba(77,171,255,.18)'; g.lineWidth = 1;
    for (let k = -base; k < w; k += 7) { g.beginPath(); g.moveTo(x + k, base); g.lineTo(x + k + base, 0); g.stroke(); } g.restore();
  }
  if (v.bestClip) {
    const x = v.bestClip.start * bw, w = (v.bestClip.end - v.bestClip.start) * bw;
    const gr = g.createLinearGradient(0, 0, 0, base); gr.addColorStop(0, 'rgba(255,209,102,.26)'); gr.addColorStop(1, 'rgba(255,209,102,.04)');
    g.fillStyle = gr; g.fillRect(x, 0, w, base);
    g.fillStyle = 'rgba(255,209,102,.9)'; g.font = '700 10.5px "Instrument Sans Variable", system-ui'; g.fillText('Best clip', x + 6, 13);
  }
  axisTime(g, n, 0, W, H);
  // song sections the artist marked: a divider and the name at the top
  const secs = (data.test.versions[v.idx] && data.test.versions[v.idx].sections) || [];
  secs.forEach((x, i) => {
    const sx = x.at * bw, ex = (i + 1 < secs.length ? secs[i + 1].at : n) * bw;
    if (i % 2) { g.fillStyle = 'rgba(255,255,255,.025)'; g.fillRect(sx, 0, ex - sx, base); }
    g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(sx, 0, 1, base);
    g.font = '600 11px "Instrument Sans Variable", system-ui'; g.fillStyle = 'rgba(235,232,245,.85)';
    const label = x.name.length * 6.5 > ex - sx - 8 ? x.name.slice(0, Math.max(1, Math.floor((ex - sx - 8) / 6.5))) : x.name;
    g.fillText(label, sx + 5, base - 6);
  });
  g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(0, mid, W, 1);
  // taps: love grows up from the midline (pink to gold when it's hot), drops grow down (blue)
  for (let i = 0; i < n; i++) {
    const k = ease((prog - (i / n) * 0.45) / 0.55);
    const up = k * (v.love[i] / maxTap) * (mid - 18), down = k * (v.drop[i] / maxTap) * (base - mid - 4);
    const bx = i * bw + Math.min(1, bw * 0.15), bwid = Math.max(1, bw - Math.min(2, bw * 0.3)), r = Math.min(3, bwid / 2);
    if (up > 0.5) {
      const gr = g.createLinearGradient(0, mid - up, 0, mid); const hot = v.love[i] / maxTap;
      gr.addColorStop(0, hot > 0.7 ? '#ffd166' : '#ff7a90'); gr.addColorStop(1, 'rgba(255,77,109,.55)');
      g.fillStyle = gr; g.beginPath(); g.roundRect ? g.roundRect(bx, mid - up, bwid, up, [r, r, 0, 0]) : g.rect(bx, mid - up, bwid, up); g.fill();
    }
    if (down > 0.5) {
      const gr = g.createLinearGradient(0, mid, 0, mid + down); gr.addColorStop(0, 'rgba(77,171,255,.5)'); gr.addColorStop(1, '#4dabff');
      g.fillStyle = gr; g.beginPath(); g.roundRect ? g.roundRect(bx, mid + 1, bwid, down, [0, 0, r, r]) : g.rect(bx, mid + 1, bwid, down); g.fill();
    }
  }
  // still listening: a glowing curve
  const pts = v.retention.slice(0, Math.max(2, Math.ceil(n * ease(prog)))).map((r, i) => [i * bw + bw / 2, 10 + (1 - r) * (base - 18)]);
  g.save(); g.shadowColor = '#ffd166'; g.shadowBlur = 10; g.strokeStyle = '#ffd166'; g.lineWidth = 2.4; g.lineJoin = 'round';
  g.beginPath(); smoothPath(g, pts); g.stroke(); g.restore();
  // play head
  if (playing && playing.v === v.idx && !audio.paused) {
    const x = audio.currentTime * bw; g.fillStyle = '#fff'; g.fillRect(x - 1, 0, 2, base);
    g.beginPath(); g.arc(x, 4, 4, 0, Math.PI * 2); g.fill();
  }
}

// ---------- playback ----------
function play(vIdx, from, until, loop = false) {
  const v = data.test.versions[vIdx]; if (!v.audioUrl) return;
  if (!audio.src.endsWith(v.audioUrl)) audio.src = v.audioUrl;
  audio.currentTime = from; audio.play();
  playing = { v: vIdx, from, until, loop };
}
audio.ontimeupdate = () => {
  if (!playing) return;
  if (playing.until != null && audio.currentTime >= playing.until) {
    if (playing.loop) audio.currentTime = playing.from; else audio.pause();
  }
};
// the play head moves smoothly (every frame while playing), not 4 times a second
(function tick() {
  if (playing && !audio.paused) { const cv = document.querySelector(`canvas[data-v="${playing.v}"]`); if (cv) draw(cv); }
  requestAnimationFrame(tick);
})();
audio.onpause = () => { if (playing) { const cv = document.querySelector(`canvas[data-v="${playing.v}"]`); if (cv) draw(cv); } document.dispatchEvent(new Event('hm:pause')); };

// ---------- clip export: cut the best clip in the browser and save it as WAV ----------
function encodeWav(buffer, start, end) {
  const sr = buffer.sampleRate, ch = buffer.numberOfChannels;
  const s0 = Math.floor(start * sr), s1 = Math.min(buffer.length, Math.floor(end * sr)), n = s1 - s0;
  const fade = Math.min(Math.floor(0.3 * sr), Math.floor(n / 4));
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    const gain = Math.min(1, i / fade, (n - i) / fade);
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][s0 + i] * gain));
      out.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

async function downloadClip(vIdx, btn) {
  const v = data.versions[vIdx], src = data.test.versions[vIdx].audioUrl;
  const label = btn.textContent; btn.disabled = true; btn.textContent = 'Cutting clip…';
  try {
    const buf = await (await fetch(src)).arrayBuffer();
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const decoded = await ctx.decodeAudioData(buf); ctx.close();
    const blob = encodeWav(decoded, v.bestClip.start, v.bestClip.end);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${data.test.title} - ${v.label} - clip ${fmt(v.bestClip.start).replace(':', 'm')}s.wav`.replace(/[\\/:*?"<>|]/g, '');
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    btn.textContent = '✓ Downloaded';
  } catch (e) { console.error(e); btn.textContent = 'Could not cut this file'; }
  setTimeout(() => { btn.disabled = false; btn.textContent = label; }, 2500);
}

// ---------- ui helpers ----------
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2500);
}
function bump(el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }

document.addEventListener('click', e => {
  const cv = e.target.closest('canvas.chart[data-v]');
  if (cv) {
    const v = data.versions[+cv.dataset.v], rect = cv.getBoundingClientRect();
    const t = ((e.clientX - rect.left) / rect.width) * v.love.length;
    if (playing && playing.v === v.idx && !audio.paused && Math.abs(audio.currentTime - t) < 1) audio.pause();
    else play(v.idx, t, null);
  }
  const c = e.target.closest('[data-clip]');
  if (c) { const v = data.versions[+c.dataset.clip]; play(v.idx, v.bestClip.start, v.bestClip.end); }
  const d = e.target.closest('[data-download]');
  if (d) downloadClip(+d.dataset.download, d);
});
let resizeT; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => data && render(), 120); });

// Owner only: how many listens this preview has left (docs/accounts-spec.md). Quietly skipped otherwise.
async function loadLimit() {
  try {
    const who = await (await fetch('/api/me', { credentials: 'same-origin' })).json();
    if (!who.user || who.user.role !== 'artist') return; // logged out or not an artist: nothing to show, no 401 in the console
    const r = await fetch('/api/me/previews', { credentials: 'same-origin' });
    if (!r.ok) return;
    const p = (await r.json()).find(x => x.id === testId); if (!p) return;
    $('limitBox').classList.remove('hidden');
    $('limitText').textContent = p.maxListens == null ? `${p.listens} listens · no limit`
      : `${p.listens} of ${p.maxListens} listens used · ${p.expired ? 'expired, new fans can’t listen' : `${p.listensLeft} left`}`;
    $('limitBar').style.width = p.maxListens ? `${Math.min(100, 100 * p.listens / p.maxListens)}%` : '0';
    loadListeners();
  } catch {}
}

// Owner only: which followers already heard it (names), everyone else as counts.
async function loadListeners() {
  try {
    const r = await fetch(`/api/tests/${testId}/listeners?${q}`, { credentials: 'same-origin' });
    if (!r.ok) return;
    const d = await r.json();
    $('listenersBox').classList.remove('hidden');
    $('listenersTitle').textContent = d.followersTotal
      ? `${d.followers.length} of your ${d.followersTotal} follower${d.followersTotal === 1 ? '' : 's'} listened`
      : 'No followers yet';
    const other = [d.otherAccounts && `${d.otherAccounts} other account${d.otherAccounts === 1 ? '' : 's'}`,
      d.anonymous && `${d.anonymous} without an account`].filter(Boolean).join(' · ');
    $('listenersOther').textContent = other ? `· plus ${other}` : '';
    const shown = d.followers.slice(0, 12);
    $('listenersList').innerHTML = shown.map(f =>
      `<span style="display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;padding:4px 12px 4px 4px;border-radius:99px;border:1px solid var(--line);background:#0f0f14">${
        /^\/avatars\/[\w-]+\.(png|jpg|webp)$/.test(f.avatarUrl || '') ? `<img src="${esc(f.avatarUrl)}" alt="" width="22" height="22" style="border-radius:50%;object-fit:cover">`
        : `<span class="avatar xs" aria-hidden="true">${esc((f.name || '?').charAt(0).toUpperCase())}</span>`}${esc(f.name)}</span>`).join('')
      + (d.followers.length > shown.length ? `<span class="muted" style="font-size:13px;font-weight:600;padding:4px 12px;border-radius:99px;border:1px solid var(--line);background:#0f0f14">+${d.followers.length - shown.length} more</span>` : '');
  } catch {}
}

// Section nav: highlight the section on screen.
if (window.IntersectionObserver) {
  const links = [...document.querySelectorAll('.secnav a')];
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) links.forEach(a => a.classList.toggle('on', a.getAttribute('href') === `#${e.target.id}`));
  }), { rootMargin: '-80px 0px -60% 0px' });
  document.querySelectorAll('.dsec').forEach(s => io.observe(s));
}

// ---------- artist share card: a 1080x1350 PNG for Instagram ----------
async function shareCard() {
  if (!data || !data.sessions) return toast('Share it once the first fans have voted');
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), F = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const bg = g.createRadialGradient(200, 0, 50, 200, 0, 1100); bg.addColorStop(0, '#3a0f1c'); bg.addColorStop(1, '#0b0b0f');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const wrap = (text, x, y, maxW, lh) => { const words = text.split(' '); let line = '';
    for (const w of words) { const t = line ? `${line} ${w}` : w; if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t; }
    g.fillText(line, x, y); return y; };
  g.fillStyle = '#ff4d6d'; g.beginPath(); g.arc(96, 104, 14, 0, 7); g.fill();
  g.fillStyle = '#f4f1ea'; g.font = `800 34px ${F}`; g.fillText('HYPEMAP', 124, 116);
  g.fillStyle = '#ffd166'; g.font = `800 30px ${F}`; g.fillText('BLIND TEST RESULTS', 80, 220);
  g.fillStyle = '#f4f1ea'; g.font = `800 80px ${F}`; let y = wrap(`“${data.test.title}”`, 80, 315, 920, 88);
  g.fillStyle = '#b9b9c8'; g.font = `500 40px ${F}`; g.fillText(data.test.artist, 80, y + 62);
  const rows = [...data.versions].sort((a, b) => b.votes - a.votes), total = data.totalVotes || 1, top = rows[0];
  // hero: the winning version
  y += 130;
  g.fillStyle = 'rgba(255,209,102,.10)'; g.beginPath(); g.roundRect(60, y, 960, 250, 32); g.fill();
  g.fillStyle = '#ffd166'; g.font = `800 28px ${F}`; g.fillText('FANS PICKED', 104, y + 62);
  g.fillStyle = '#f4f1ea'; g.font = `800 72px ${F}`; g.fillText(`🏆 ${top.label}`, 104, y + 150);
  g.fillStyle = '#ffd166'; g.font = `800 44px ${F}`; g.fillText(`${Math.round(100 * top.votes / total)}% ranked it 1st`, 104, y + 212);
  // the others
  y += 310;
  rows.forEach(v => {
    const share = v.votes / total;
    g.fillStyle = '#f4f1ea'; g.font = `600 38px ${F}`; g.fillText(v.label, 80, y + 40);
    g.font = `800 38px ${F}`; g.textAlign = 'right'; g.fillText(`${Math.round(share * 100)}%`, 1000, y + 40); g.textAlign = 'left';
    g.fillStyle = 'rgba(255,255,255,.1)'; g.beginPath(); g.roundRect(80, y + 60, 920, 20, 10); g.fill();
    g.fillStyle = VCOLORS[v.idx]; g.beginPath(); g.roundRect(80, y + 60, Math.max(20, 920 * share), 20, 10); g.fill();
    y += 118;
  });
  // stat row
  const w = data.winner != null ? data.versions[data.winner] : null;
  const stats = [[`${data.sessions}`, 'fans listened blind'], w && w.bestClip ? [`${fmt(w.bestClip.start)}–${fmt(w.bestClip.end)}`, 'best moment'] : null].filter(Boolean);
  y = Math.max(y + 20, 1110);
  stats.forEach(([big, small], i) => {
    const x = 80 + i * 470;
    g.fillStyle = '#f4f1ea'; g.font = `800 56px ${F}`; g.fillText(big, x, y + 50);
    g.fillStyle = '#b9b9c8'; g.font = `500 30px ${F}`; g.fillText(small, x, y + 94);
  });
  g.fillStyle = '#6f6f80'; g.font = `500 26px ${F}`; g.fillText('Tested before release with HypeMap', 80, 1300);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const file = new File([blob], `${data.test.title} - HypeMap results.png`.replace(/[\\/:*?"<>|]/g, ''), { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'HypeMap results' }); return; } catch {} }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Results image saved');
}
$('shareCard').onclick = shareCard;

document.body.classList.add('intro'); setTimeout(() => document.body.classList.remove('intro'), 2500);
refresh().then(ok => { if (!ok) return; connectLive(); loadLimit(); });
