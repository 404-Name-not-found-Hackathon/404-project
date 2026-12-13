const $ = id => document.getElementById(id);
const id = location.pathname.split('/').pop();
const key = new URLSearchParams(location.search).get('key') || '';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pv = p => (p < 0.001 ? '< 0.001' : `= ${p.toFixed(3)}`);
const pct = x => `${((x - 1) / 4) * 100}%`; // 1..5 scale -> 0..100%
let qrSet = false;

function ciBar(mean, low, high, avg) {
  if (mean == null) return '<div class="ci"></div>';
  const lo = Math.max(1, low ?? mean), hi = Math.min(5, high ?? mean);
  return `<div class="ci">${[2, 3, 4].map(k => `<span class="axis" style="left:${pct(k)}"></span>`).join('')}
    ${avg != null ? `<span class="avg" style="left:${pct(avg)}"></span>` : ''}
    <span class="range" style="left:${pct(lo)};width:calc(${pct(hi)} - ${pct(lo)})"></span>
    <span class="dot" style="left:${pct(Math.max(1, Math.min(5, mean)))}"></span></div>`;
}

async function refresh() {
  const r = await fetch(`/api/concerts/${id}/results?key=${encodeURIComponent(key)}`);
  const d = await r.json();
  if (!r.ok) {
    // statistics are only for the artist: 401 = not logged in, 403 = logged in as someone else
    const next = encodeURIComponent(location.pathname + location.search);
    if (r.status === 401) $('title').innerHTML = `Only the artist can see this. <a href="/login?next=${next}">Log in</a> with the artist’s account.`;
    else $('title').textContent = r.status === 403 ? 'Only the artist can see these statistics.' : 'Dashboard not found. Check your private link.';
    return;
  }
  const c = d.concert;
  $('title').textContent = `${c.artist} live`;
  $('sub').textContent = `${c.venue}${c.date ? ' · ' + c.date : ''} · ${c.setlist.length} songs`;
  $('code').textContent = c.code;
  if (!qrSet) { qrSet = true; $('qr').src = `/qr.svg?data=${encodeURIComponent(`${location.origin}/c/${c.id}?code=${c.code}`)}`; }

  $('sReviews').textContent = d.reviews;
  $('offerLink').href = `/studio?offer=${encodeURIComponent(c.id)}#rewards`;
  $('fromAccounts').textContent = typeof d.reviewsFromAccounts === 'number' && d.reviews
    ? `${d.reviewsFromAccounts} of ${d.reviews} reviews came from fans with an account, who can earn points.` : '';
  $('sFav').textContent = d.ranked.length ? d.songs[d.ranked[0]].title : '–';
  const crit = d.criteria.filter(x => x.n);
  $('sShow').textContent = crit.length ? `${(crit.reduce((a, x) => a + x.mean, 0) / crit.length).toFixed(1)} / 5` : '–';
  const weak = [...crit].sort((a, b) => a.mean - b.mean)[0];
  $('sWeak').textContent = weak ? `${weak.emoji} ${weak.label}` : '–';
  $('findings').innerHTML = d.findings.length ? d.findings.map(f => `<li>${esc(f)}</li>`).join('') : '<li class="muted">Waiting for the first reviews…</li>';

  const all = d.songs.filter(s => s.n), avg = all.length ? all.reduce((a, s) => a + s.adjusted * s.n, 0) / all.reduce((a, s) => a + s.n, 0) : null;
  const order = [...d.ranked, ...d.songs.filter(s => !s.n).map(s => s.idx)];
  const label = { highlight: '▲ crowd peak', rework: '▼ rework', keep: 'solid' };
  $('setlist').innerHTML = order.map((i, rank) => {
    const s = d.songs[i], v = d.verdicts[i];
    return `<div class="setrow"><span class="num">${rank + 1}</span><div>
      <div class="head"><span><b>${esc(s.title)}</b>${s.n ? `<span class="verdict ${v.verdict}">${label[v.verdict]}</span>` : ''}</span>
        <span class="muted small">${s.n ? `${s.adjusted} / 5 · CI ${s.low ?? '–'}–${s.high ?? '–'} · ${s.n} reviews${v.p != null ? ` · p ${pv(v.p)}` : ''}` : 'no reviews yet'}</span></div>
      ${ciBar(s.adjusted, s.low, s.high, avg)}
      ${s.tags.length ? `<div class="tagline">${s.tags.map(t => `<span>${esc(t.label)} · ${t.count}</span>`).join('')}</div>` : ''}
      <span class="muted small">played #${i + 1} in the set</span>
    </div></div>`;
  }).join('');

  $('criteria').innerHTML = d.criteria.map(x => `<div style="margin-bottom:10px">
    <div class="head" style="display:flex;justify-content:space-between"><b>${x.emoji} ${esc(x.label)}</b><span class="muted small">${x.n ? `${x.mean} / 5 · CI ${x.low ?? '–'}–${x.high ?? '–'}` : '–'}</span></div>
    ${ciBar(x.mean, x.low, x.high, null)}</div>`).join('');

  const grouped = new Map();
  for (const cm of d.comments) { const k = cm.text.trim().toLowerCase(); const g = grouped.get(k) || { ...cm, count: 0 }; g.count++; grouped.set(k, g); }
  $('comments').innerHTML = grouped.size ? [...grouped.values()].sort((a, b) => b.count - a.count).map(cm => `<div class="comment"><i class="s-${cm.sentiment}" title="${cm.sentiment}"></i><span>${esc(cm.text)}${cm.count > 1 ? ` <b style="color:var(--accent)">×${cm.count}</b>` : ''}</span></div>`).join('')
    : '<p class="muted small">No comments yet.</p>';
}
refresh();
setInterval(refresh, 5000);
