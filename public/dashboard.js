const $ = id => document.getElementById(id);
const testId = location.pathname.split('/').pop();
const key = new URLSearchParams(location.search).get('key') || '';
const q = `key=${encodeURIComponent(key)}`;
const audio = $('audio');
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const VCOLORS = ['#c084fc', '#34d399', '#fb923c'];

$('fanLink').value = `${location.origin}/t/${testId}`;
$('copy').onclick = () => { navigator.clipboard.writeText($('fanLink').value); $('copy').textContent = 'Copied'; };

let data, playing = null, lastSessions = null;

// ---------- data ----------
async function refresh() {
  const r = await fetch(`/api/tests/${testId}/results?${q}`);
  const d = await r.json();
  if (!r.ok) { $('title').textContent = 'Dashboard not found. Check your private link.'; return; }
  const isNew = lastSessions != null && d.sessions > lastSessions;
  const changed = d.sessions !== lastSessions;
  lastSessions = d.sessions; data = d; render();
  if (isNew) { toast('🎧 A new fan just finished listening'); bump($('sFans')); }
  if (changed) loadNotes(false);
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
      <div class="note"><span class="num">${i + 1}</span><div><b>${esc(n.title)}</b><p>${esc(n.detail)}</p></div></div>`).join('')
      : '<p class="muted">Waiting for the first fans…</p>';
  } catch { $('notes').innerHTML = '<p class="muted">Could not load notes.</p>'; }
  $('aiRefresh').disabled = false;
}
$('aiRefresh').onclick = () => loadNotes(true);

// ---------- live updates: SSE, with polling as a fallback ----------
function connectLive() {
  if (!window.EventSource) return setInterval(() => audio.paused && refresh(), 5000);
  const es = new EventSource(`/api/tests/${testId}/stream?${q}`);
  es.addEventListener('update', () => refresh());
  es.onopen = () => $('live').classList.remove('hidden');
  es.onerror = () => $('live').classList.add('hidden');
}

// ---------- render ----------
function render() {
  const { test, versions } = data;
  $('title').textContent = `“${test.title}”`;
  $('sub').textContent = `${test.artist} · ${versions.length} versions · blind test`;
  $('sFans').textContent = data.sessions;
  $('sWinner').textContent = data.winner != null ? versions[data.winner].label : '–';
  $('sLove').textContent = versions.reduce((a, v) => a + v.loveTotal, 0);
  $('sDrop').textContent = versions.reduce((a, v) => a + v.dropTotal, 0);
  $('insights').innerHTML = data.insights.length
    ? data.insights.map(i => `<li>${esc(i)}</li>`).join('') : '<li class="muted">Waiting for the first fans…</li>';

  $('votes').innerHTML = versions.map(v => {
    const pct = data.totalVotes ? Math.round(100 * v.votes / data.totalVotes) : 0;
    return `<div class="vote"><span><i style="background:${VCOLORS[v.idx]}"></i>${esc(v.label)}${v.idx === data.winner ? ' 🏆' : ''}</span>
      <div class="vbar"><div style="width:${pct}%;background:${VCOLORS[v.idx]}"></div></div><b>${pct}%</b></div>`;
  }).join('');
  drawCompare();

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
  document.querySelectorAll('canvas.chart[data-v]').forEach(draw);
}

function setupCanvas(cv) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
  return { g, W, H };
}

function drawCompare() {
  const cv = $('compare'); const { g, W, H } = setupCanvas(cv);
  const maxDur = Math.max(...data.versions.map(v => v.duration));
  const pad = { l: 34, b: 18, t: 8 };
  g.font = '11px system-ui'; g.fillStyle = css('--muted'); g.strokeStyle = css('--line');
  for (const p of [0, 0.5, 1]) {
    const y = pad.t + (1 - p) * (H - pad.t - pad.b);
    g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W, y); g.stroke();
    g.fillText(`${p * 100}%`, 2, y + 4);
  }
  const stepS = maxDur > 240 ? 60 : maxDur > 90 ? 30 : 10;
  for (let s = 0; s < maxDur; s += stepS) g.fillText(fmt(s), pad.l + (s / maxDur) * (W - pad.l), H - 3);
  for (const v of data.versions) {
    if (!v.listeners) continue;
    g.strokeStyle = VCOLORS[v.idx]; g.lineWidth = v.idx === data.winner ? 3 : 2; g.beginPath();
    v.retention.forEach((r, i) => {
      const x = pad.l + ((i + 0.5) / maxDur) * (W - pad.l), y = pad.t + (1 - r) * (H - pad.t - pad.b);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.stroke();
  }
}

function draw(cv) {
  const v = data.versions[+cv.dataset.v];
  const { g, W, H } = setupCanvas(cv);
  const n = v.love.length, bw = W / n, mid = H * 0.55;
  const maxTap = Math.max(1, ...v.love, ...v.drop);

  g.fillStyle = 'rgba(77,171,255,.15)';
  for (const z of v.dropZones) g.fillRect(z.start * bw, 0, (z.end - z.start) * bw, H);
  if (v.bestClip) { g.fillStyle = 'rgba(255,209,102,.18)'; g.fillRect(v.bestClip.start * bw, 0, (v.bestClip.end - v.bestClip.start) * bw, H); }

  g.strokeStyle = css('--line'); g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke();
  for (let i = 0; i < n; i++) {
    const up = (v.love[i] / maxTap) * (mid - 14), down = (v.drop[i] / maxTap) * (H - mid - 18);
    g.fillStyle = css('--love'); g.fillRect(i * bw + 0.5, mid - up, Math.max(1, bw - 1), up);
    g.fillStyle = css('--drop'); g.fillRect(i * bw + 0.5, mid, Math.max(1, bw - 1), down);
  }
  g.strokeStyle = css('--accent'); g.lineWidth = 2; g.beginPath();
  v.retention.forEach((r, i) => { const x = i * bw + bw / 2, y = 8 + (1 - r) * (H - 26); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.stroke();
  g.fillStyle = css('--muted'); g.font = '11px system-ui';
  const stepS = n > 240 ? 60 : n > 90 ? 30 : 10;
  for (let s = 0; s < n; s += stepS) g.fillText(fmt(s), s * bw + 2, H - 3);
  if (playing && playing.v === v.idx && !audio.paused) { g.fillStyle = '#fff'; g.fillRect(audio.currentTime * bw, 0, 2, H); }
}

// ---------- playback ----------
function play(vIdx, from, until) {
  const v = data.test.versions[vIdx]; if (!v.audioUrl) return;
  if (!audio.src.endsWith(v.audioUrl)) audio.src = v.audioUrl;
  audio.currentTime = from; audio.play();
  playing = { v: vIdx, until };
}
audio.ontimeupdate = () => {
  if (!playing) return;
  if (playing.until != null && audio.currentTime >= playing.until) audio.pause();
  const cv = document.querySelector(`canvas[data-v="${playing.v}"]`); if (cv) draw(cv);
};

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
window.addEventListener('resize', () => data && render());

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
      `<span style="font-size:13px;font-weight:600;padding:4px 12px;border-radius:99px;border:1px solid var(--line);background:#0f0f14">${esc(f.name)}</span>`).join('')
      + (d.followers.length > shown.length ? `<span class="muted" style="font-size:13px;font-weight:600;padding:4px 12px;border-radius:99px;border:1px solid var(--line);background:#0f0f14">+${d.followers.length - shown.length} more</span>` : '');
  } catch {}
}

refresh().then(() => { connectLive(); loadLimit(); setInterval(loadLimit, 15000); });
