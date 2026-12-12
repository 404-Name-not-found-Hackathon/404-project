const $ = id => document.getElementById(id);
const testId = location.pathname.split('/').pop();
const key = new URLSearchParams(location.search).get('key');
const audio = $('audio');
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

$('fanLink').value = `${location.origin}/t/${testId}`;
$('copy').onclick = () => { navigator.clipboard.writeText($('fanLink').value); $('copy').textContent = 'Copied'; };

let data, playing = null;

async function refresh() {
  const r = await fetch(`/api/tests/${testId}/results?key=${encodeURIComponent(key || '')}`);
  const d = await r.json();
  if (!r.ok) { $('title').textContent = 'Dashboard not found. Check your private link.'; return; }
  data = d; render();
}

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

  $('charts').innerHTML = versions.map(v => `
    <div class="panel">
      <div class="vhead">
        <h2>${esc(v.label)}${v.idx === data.winner ? '<span class="badge">WINNER</span>' : ''}</h2>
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
      ${v.bestClip ? `<p style="margin:12px 0 0"><button class="ghost" data-clip="${v.idx}">▶ Play best clip</button></p>` : ''}
    </div>`).join('');
  document.querySelectorAll('canvas.chart').forEach(draw);
}

function draw(cv) {
  const v = data.versions[+cv.dataset.v];
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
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
  // retention line
  g.strokeStyle = css('--accent'); g.lineWidth = 2; g.beginPath();
  v.retention.forEach((r, i) => { const x = i * bw + bw / 2, y = 8 + (1 - r) * (H - 26); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.stroke();
  // time axis
  g.fillStyle = css('--muted'); g.font = '11px system-ui';
  const stepS = n > 240 ? 60 : n > 90 ? 30 : 10;
  for (let s = 0; s < n; s += stepS) g.fillText(fmt(s), s * bw + 2, H - 3);
  // playhead
  if (playing && playing.v === v.idx && !audio.paused) {
    g.fillStyle = '#fff'; g.fillRect(audio.currentTime * bw, 0, 2, H);
  }
}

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

document.addEventListener('click', e => {
  const cv = e.target.closest('canvas.chart');
  if (cv) {
    const v = data.versions[+cv.dataset.v], rect = cv.getBoundingClientRect();
    const t = ((e.clientX - rect.left) / rect.width) * v.love.length;
    if (playing && playing.v === v.idx && !audio.paused && Math.abs(audio.currentTime - t) < 1) audio.pause();
    else play(v.idx, t, null);
  }
  const c = e.target.closest('[data-clip]');
  if (c) { const v = data.versions[+c.dataset.clip]; play(v.idx, v.bestClip.start, v.bestClip.end); }
});
window.addEventListener('resize', () => data && document.querySelectorAll('canvas.chart').forEach(draw));

refresh();
setInterval(() => { if (audio.paused) refresh(); }, 5000);
