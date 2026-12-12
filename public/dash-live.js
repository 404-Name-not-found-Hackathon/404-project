// Dashboard extras (loaded after dashboard.js and present.js):
// 1. Trust badge: how much of the feedback is authentic, what was left out of the numbers and why, "show all".
// 2. "Released it?": the artist says which version came out; fans who called it get bonus points.
// 3. Live taps on the projector: every 🔥/💤 a fan taps while listening lands on that version's lane at that second.
(() => {
  const $ = id => document.getElementById(id);
  const testId = location.pathname.split('/').pop();
  const params = new URLSearchParams(location.search), key = params.get('key') || '', showingAll = params.get('all') === '1';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const COLORS = ['#c084fc', '#34d399', '#fb923c'];
  const WHY = { 'too-fast': 'rushed', 'same-rating-everywhere': 'same rating for everything', 'ranking-contradicts-ratings': 'ranking contradicts ratings',
    'comment-contradicts-rating': 'comment contradicts rating', 'tap-spam': 'tap spam', 'few-songs': 'barely listened' };
  let data = null;

  // ---------- 1. trust badge ----------
  const badge = document.createElement('div');
  badge.className = 'trust hidden'; badge.id = 'trust';
  $('sub').insertAdjacentElement('afterend', badge);
  function renderTrust() {
    const t = data && data.trust; if (!t || !t.total) { badge.classList.add('hidden'); return; }
    const why = Object.entries(t.why || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${WHY[k] || k}: ${n}`).join(', ');
    const tone = t.share >= 85 ? 'good' : t.share >= 60 ? 'ok' : 'low';
    const link = new URL(location.href); if (showingAll) link.searchParams.delete('all'); else link.searchParams.set('all', '1');
    badge.className = `trust ${tone}`;
    badge.innerHTML = `<span class="tr-ring" style="--p:${t.share}" aria-hidden="true"><b>${t.share}%</b></span>
      <div class="tr-text"><b>${t.share}% authentic feedback</b>
        <span>${t.excluded ? `${t.excluded} of ${t.total} review${t.total === 1 ? '' : 's'} ${showingAll ? 'look unreliable' : 'left out of the numbers'}${why ? ` (${esc(why)})` : ''}.` : `All ${t.total} reviews look real: full listens, consistent answers.`}</span></div>
      ${t.excluded ? `<a class="tr-toggle" href="${esc(link.pathname + link.search)}">${showingAll ? 'Authentic only' : 'Include all'}</a>` : ''}`;
  }

  // ---------- 2. released it? ----------
  const rel = document.createElement('div');
  rel.className = 'panel release hidden'; rel.id = 'release';
  const anchor = document.querySelector('.takeaways');
  if (anchor) anchor.insertAdjacentElement('afterend', rel);
  function renderRelease() {
    if (!data || !rel.isConnected) return;
    const t = data.test, labels = t.labels || [];
    rel.classList.toggle('hidden', !data.sessions && !t.released);
    if (t.released) {
      rel.innerHTML = `<div class="rl-done"><span class="rl-em" aria-hidden="true">🚀</span><div><b>You released “${esc(labels[t.released.v])}”</b>
        <span>${t.released.calledIt ? `${t.released.calledIt} fan${t.released.calledIt === 1 ? '' : 's'} called it and got bonus points 🎯` : 'No logged-in fan had it at #1 this time.'}</span></div></div>`;
      return;
    }
    const lead = data.winner != null ? data.winner : null;
    rel.innerHTML = `<div class="vhead"><h2>Released it?</h2></div>
      <p class="muted">Tell fans which version came out. Everyone who ranked it first gets bonus points and a “You called it” in their feed.</p>
      <div class="rl-btns">${labels.map((l, i) => `<button type="button" class="ghost rl-pick" data-v="${i}"><i style="background:${COLORS[i]}"></i>${esc(l)}${i === lead ? ' <small>fans’ pick</small>' : ''}</button>`).join('')}</div>
      <p class="small err" id="rlMsg" role="alert"></p>`;
  }
  rel.addEventListener('click', async e => {
    const b = e.target.closest('.rl-pick'); if (!b) return;
    if (b.dataset.sure !== '1') {
      rel.querySelectorAll('.rl-pick').forEach(x => { x.dataset.sure = ''; x.classList.remove('sure'); });
      b.dataset.sure = '1'; b.classList.add('sure'); $('rlMsg').textContent = 'Tap again to confirm. Fans are told right away, and this can’t be undone.'; return;
    }
    b.disabled = true;
    const r = await fetch(`/api/tests/${testId}/release?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: +b.dataset.v }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { b.disabled = false; $('rlMsg').textContent = d.error || 'Could not save'; return; }
    data.test.released = d.released; renderRelease();
    if (window.HMFx && HMFx.confetti) { const rc = rel.getBoundingClientRect(); HMFx.confetti({ x: rc.left + rc.width / 2, y: rc.top + 30 }); }
  });

  document.addEventListener('hm:data', e => { data = e.detail; renderTrust(); renderRelease(); });

  // ---------- 3. live taps ----------
  const pr = document.querySelector('#present .pr-right');
  let lanes = null, ctx = null, comets = [], heat = [], raf = 0, lastTap = 0;
  const counts = { love: 0, drop: 0 };
  if (pr) {
    pr.insertAdjacentHTML('beforeend', `<div class="pr-live" id="prLive">
      <div class="pr-live-head"><span class="pr-dot" aria-hidden="true"></span><span><b id="prListening">0</b> listening now</span>
        <span><b id="prLove">0</b> 🔥</span><span><b id="prDrop">0</b> 💤</span></div>
      <canvas id="prLanes" aria-label="Live taps on each version, second by second"></canvas><div class="pr-floats" id="prFloats" aria-hidden="true"></div></div>`);
    lanes = $('prLanes'); ctx = lanes.getContext('2d');
  }
  const durations = () => ((data && data.test && data.test.versions) || []).map((v, i) => v.duration || (data.versions[i] && data.versions[i].duration) || 180);
  function size() {
    if (!lanes) return;
    const r = lanes.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    lanes.width = Math.max(1, Math.round(r.width * dpr)); lanes.height = Math.max(1, Math.round(r.height * dpr));
  }
  function draw() {
    raf = 0; if (!lanes || $('present').classList.contains('hidden')) return;
    const W = lanes.width, H = lanes.height, n = Math.max(1, (data && data.test.labels || []).length), lh = H / n, now = performance.now();
    ctx.clearRect(0, 0, W, H);
    for (let i = 0; i < n; i++) {
      const y = lh * i + lh * 0.62;
      ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(0, y - 2, W, 4);
      ctx.fillStyle = '#b9b9c8'; ctx.font = `700 ${Math.round(lh * 0.2)}px "Syne Variable", system-ui, sans-serif`;
      ctx.fillText((data && data.test.labels[i]) || '', 0, lh * i + lh * 0.3);
      const hrow = heat[i] || [];
      for (let b = 0; b < hrow.length; b++) if (hrow[b]) {           // what this room has loved so far, as a soft glow
        const x = (b + 0.5) / hrow.length * W, a = Math.min(0.55, hrow[b] * 0.12);
        const g = ctx.createRadialGradient(x, y, 0, x, y, lh * 0.45); g.addColorStop(0, `rgba(255,77,109,${a})`); g.addColorStop(1, 'rgba(255,77,109,0)');
        ctx.fillStyle = g; ctx.fillRect(x - lh * 0.45, y - lh * 0.45, lh * 0.9, lh * 0.9);
      }
    }
    comets = comets.filter(c => now - c.born < 2600);
    for (const c of comets) {
      const age = (now - c.born) / 2600, y = lh * c.v + lh * 0.62, r = lh * (0.08 + age * 0.35);
      ctx.beginPath(); ctx.arc(c.x * W, y, r, 0, Math.PI * 2);
      ctx.strokeStyle = c.type === 'love' ? `rgba(255,209,102,${1 - age})` : `rgba(77,171,255,${1 - age})`; ctx.lineWidth = Math.max(2, lh * 0.03); ctx.stroke();
      ctx.beginPath(); ctx.arc(c.x * W, y, lh * 0.06, 0, Math.PI * 2); ctx.fillStyle = c.type === 'love' ? `rgba(255,77,109,${1 - age * 0.6})` : `rgba(77,171,255,${1 - age * 0.6})`; ctx.fill();
    }
    if (comets.length) raf = requestAnimationFrame(draw);
  }
  function onTap(t) {
    if (!lanes || !data) return;
    const d = durations()[t.v] || 180, x = Math.max(0, Math.min(1, t.t / d));
    counts[t.type]++; $('prListening').textContent = t.listening; $(t.type === 'love' ? 'prLove' : 'prDrop').textContent = counts[t.type];
    if (t.type === 'love') { const bins = (heat[t.v] = heat[t.v] || new Array(48).fill(0)); bins[Math.min(47, Math.floor(x * 48))]++; }
    if (!REDUCED) {
      comets.push({ v: t.v, x, type: t.type, born: performance.now() });
      const f = document.createElement('span'), lr = lanes.getBoundingClientRect(), n = data.test.labels.length;
      f.textContent = t.type === 'love' ? '🔥' : '💤';
      f.style.left = `${x * lr.width}px`; f.style.top = `${(t.v + 0.62) * lr.height / n}px`;
      $('prFloats').appendChild(f); setTimeout(() => f.remove(), 1600);
    }
    if (!raf) raf = requestAnimationFrame(draw);
    lastTap = Date.now();
  }
  document.addEventListener('hm:tap', e => {
    onTap(e.detail);
    const live = $('live'); if (live && !live.dataset.now) { live.dataset.now = '1'; live.insertAdjacentHTML('beforeend', ' <span id="liveNow"></span>'); }
    const ln = $('liveNow'); if (ln) ln.textContent = `· ${e.detail.listening} listening`;
  });
  setInterval(() => { const ln = $('liveNow'); if (ln && Date.now() - lastTap > 45000) ln.textContent = ''; }, 5000);
  new MutationObserver(() => { if (!$('present').classList.contains('hidden')) { size(); if (!raf) raf = requestAnimationFrame(draw); } })
    .observe($('present'), { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', () => { size(); if (!raf) raf = requestAnimationFrame(draw); });
})();
