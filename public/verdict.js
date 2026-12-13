// The verdict: the top of the artist dashboard, written like a short report from a good A&R.
// One clear call (what to release and how sure we are), a step-by-step plan, and six diagnostics that each say
// what the number means and what to do about it. Built from /results (taps, votes, retention; dashboard.js sends it
// as 'hm:data') and /stats (ratings, confidence intervals, significance). Only authentic reviews count (see trust).
(() => {
  const $ = id => document.getElementById(id);
  const testId = location.pathname.split('/').pop();
  const params = new URLSearchParams(location.search);
  const q = `key=${encodeURIComponent(params.get('key') || '')}${params.get('all') === '1' ? '&all=1' : ''}${params.get('who') ? `&who=${encodeURIComponent(params.get('who'))}` : ''}`;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const pct = x => `${Math.round(x * 100)}%`;
  const COLORS = ['#c084fc', '#34d399', '#fb923c'];
  const host = $('overview'); if (!host) return;
  const box = document.createElement('section');
  box.className = 'verdict'; box.id = 'verdict'; box.setAttribute('aria-labelledby', 'vdTitle');
  host.prepend(box);
  let data = null, stats = null, t = 0;

  document.addEventListener('hm:data', e => { data = e.detail; clearTimeout(t); t = setTimeout(load, 120); });
  async function load() {
    try { const r = await fetch(`/api/tests/${testId}/stats?${q}`); if (r.ok) { stats = await r.json(); document.dispatchEvent(new CustomEvent('hm:statsdata', { detail: stats })); } } catch { /* render with what we have */ }
    render();
  }

  // ---------- the reasoning ----------
  function analyse() {
    const V = data.versions, n = data.sessions, total = data.totalVotes || 0;
    const byVotes = V.slice().sort((a, b) => b.votes - a.votes || (a.avgRank || 9) - (b.avgRank || 9));
    const win = data.winner != null ? V[data.winner] : byVotes[0], run = byVotes.find(v => v !== win);
    const sv = stats && stats.votes, share = i => (sv && sv.shares[i]) || { share: total ? V[i].votes / total : 0, low: 0, high: 1 };
    const ws = share(win.idx), rs = run ? share(run.idx) : { share: 0, low: 0, high: 0 };
    let level, levelText;
    if (n < 10) { level = 'early'; levelText = `Too early to call: ${n} authentic fan${n === 1 ? '' : 's'} so far. Results usually settle around 30.`; }
    else if (sv && sv.significant && ws.low > rs.high) { level = 'strong'; levelText = `Strong. Even in the worst case (95% interval) ${esc(win.label)} still beats ${esc(run.label)}. ${sv.chiSquare.p < 0.001 ? 'p < 0.001' : `p = ${sv.chiSquare.p}`}.`; }
    else if (sv && sv.significant) { level = 'good'; levelText = `Clear. A lead this size is very unlikely to be chance (${sv.chiSquare.p < 0.001 ? 'p < 0.001' : `p = ${sv.chiSquare.p}`}), but the margins overlap a little.`; }
    else {
      level = 'close';
      const d = Math.max(0.05, ws.share - rs.share), need = Math.min(500, Math.max(30, Math.ceil(4 / (d * d))));
      levelText = `Too close to call yet: ${pct(ws.share)} vs ${pct(rs.share)}. About ${need} authentic fans would settle it.`;
    }
    // what fans tune out of, starting with the winner (that's the one going out)
    const zones = V.flatMap(v => (v.dropZones || []).map(z => ({ ...z, v }))).filter(z => z.drops >= Math.max(3, n * 0.15));
    const winZone = zones.filter(z => z.v === win).sort((a, b) => b.drops - a.drops)[0];
    const worst = zones.sort((a, b) => b.drops - a.drops)[0];
    // a criterion where another version is clearly better: borrow it
    const borrow = stats ? (stats.comparisons || []).filter(c => c.significant && c.best !== win.idx).map(c => ({ c, crit: stats.criteria.find(k => k.key === c.key), from: V[c.best] }))[0] : null;
    const winNotes = stats ? (stats.noteStats || []).find(s => s.v === win.idx) : null;
    const quote = stats ? (stats.notes || []).filter(x => x.v === win.idx && x.text && x.sentiment === 'positive').slice(-1)[0] : null;
    // song sections: per section, 🔥 per 10 s and how many stay; then the same section across versions
    const tv = data.test.versions || [];
    const secs = V.map(v => {
      const list = (tv[v.idx] && tv[v.idx].sections) || [], dur = v.love.length;
      return list.map((x, i) => {
        const a = Math.max(0, Math.floor(x.at)), b = Math.min(dur, Math.ceil(i + 1 < list.length ? list[i + 1].at : dur));
        if (b <= a) return null;
        const sum = arr => arr.slice(a, b).reduce((p, q) => p + q, 0), len = b - a;
        const r0 = v.retention[a] || 0, r1 = v.retention[b - 1] || 0;
        return { v: v.idx, name: x.name, key: x.name.toLowerCase(), a, b, love: (sum(v.love) / Math.max(1, v.listeners)) / (len / 10), drop: (sum(v.drop) / Math.max(1, v.listeners)) / (len / 10), kept: r0 ? r1 / r0 : 1 };
      }).filter(Boolean);
    });
    const names = []; secs.flat().forEach(x => { if (!names.some(n2 => n2.key === x.key)) names.push({ key: x.key, name: x.name }); });
    const rows = names.map(nm => ({ ...nm, cells: V.map(v => secs[v.idx].find(x => x.key === nm.key) || null) }));
    const steal = rows.map(r => {
      const w = r.cells[win.idx], best = r.cells.filter(Boolean).sort((p, q) => q.love - p.love)[0];
      return w && best && best.v !== win.idx && best.love > w.love * 1.4 && best.love - w.love > 0.15 ? { row: r, best, w } : null;
    }).filter(Boolean).sort((p, q) => (q.best.love - q.w.love) - (p.best.love - p.w.love))[0];
    // your fans vs new ears
    const seg = data.segments, pickOf = g => (g && g.totalVotes ? g.versions[g.winner] : null);
    const fanPick = seg && seg.followers.n >= 3 ? pickOf(seg.followers) : null, newPick = seg && seg.newcomers.n >= 3 ? pickOf(seg.newcomers) : null;
    const split = fanPick && newPick && fanPick.idx !== newPick.idx;
    return { V, n, total, win, run, ws, rs, level, levelText, winZone, worst, borrow, winNotes, quote, rows, steal, seg, fanPick, newPick, split };
  }

  function plan(a) {
    const steps = [];
    if (a.level === 'strong' || a.level === 'good') steps.push(['🚀', `Release “${a.win.label}”`, `${pct(a.ws.share)} of fans ranked it first and they heard ${pct(a.win.completion)} of it on average.`]);
    else steps.push(['⏳', 'Keep the test open', a.levelText.replace(/^Too [a-z ]+: /, '')]);
    if (a.winZone) steps.push(['✂️', `Tighten ${fmt(a.winZone.start)}–${fmt(a.winZone.end)} of “${a.win.label}”`, `${a.winZone.drops} fans tapped 💤 or left right there. Shorten it or give it a lift before release.`]);
    if (a.borrow) steps.push(['🧬', `Borrow the ${a.borrow.crit ? a.borrow.crit.label.toLowerCase() : a.borrow.c.key} from “${a.borrow.from.label}”`, `Fans rate it clearly higher there (+${a.borrow.c.test.diff.toFixed(2)} out of 5, ${a.borrow.c.test.p < 0.001 ? 'p < 0.001' : `p = ${a.borrow.c.test.p}`}).`]);
    if (a.split) steps.push(['🧭', 'Two audiences, two answers', `Your followers pick “${a.V[a.fanPick.idx].label}”, new listeners pick “${a.V[a.newPick.idx].label}”. Release the one for the audience you want to grow; keep the other for live shows or a fan-only drop.`]);
    if (a.steal) steps.push(['🧩', `Use the ${a.steal.row.name.toLowerCase()} from “${a.V[a.steal.best.v].label}”`, a.steal.w.love < 0.05 ? `Fans tap 🔥 there (${a.steal.best.love.toFixed(2)} per fan every 10 s); the ${a.steal.row.name.toLowerCase()} of “${a.win.label}” gets almost none.` : `It gets ${(a.steal.best.love / a.steal.w.love).toFixed(1)}× more 🔥 than the ${a.steal.row.name.toLowerCase()} of “${a.win.label}”.`]);
    if (a.win.bestClip) steps.push(['🎬', `Cut ${fmt(a.win.bestClip.start)}–${fmt(a.win.bestClip.end)} for TikTok and Reels`, 'The 15 seconds of the winner with the most 🔥 taps. Lead the teaser with it.']);
    if (a.winNotes && a.winNotes.topTags && a.winNotes.topTags[0] && a.winNotes.negative > a.winNotes.positive) steps.push(['💬', `Listen for “${a.winNotes.topTags[0].label.replace(/^\S+\s/, '')}”`, `The tag fans used most on “${a.win.label}” (${a.winNotes.topTags[0].count}×).`]);
    return steps.slice(0, 5);
  }

  // ---------- tiny charts (SVG, no libraries) ----------
  function spark(values, { w = 260, h = 64, color = '#ff4d6d', fill = true, max = null, band = null, dur = null } = {}) {
    if (!values || !values.length) return '';
    const m = max || Math.max(1, ...values), step = w / Math.max(1, values.length - 1);
    const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 4 - (v / m) * (h - 10)).toFixed(1)}`);
    const bandRect = band && dur ? `<rect x="${(band[0] / dur) * w}" y="0" width="${((band[1] - band[0]) / dur) * w}" height="${h}" rx="6" fill="${band[2]}" />` : '';
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${bandRect}
      ${fill ? `<polygon points="0,${h} ${pts.join(' ')} ${w},${h}" fill="${color}" opacity=".18"/>` : ''}
      <polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
  }
  function smooth(a, k = 2) { return a.map((_, i) => { let s = 0, c = 0; for (let j = i - k; j <= i + k; j++) if (a[j] != null) { s += a[j]; c++; } return s / c; }); }

  // ---------- your fans vs new ears ----------
  function segCard(a) {
    const seg = a.seg; if (!seg) return '';
    const bar = (g, label) => {
      if (!g.n) return `<div class="vd-seg"><span>${label}</span><div class="vd-stack empty"></div><em>0</em></div>`;
      const tot = g.totalVotes || 1;
      return `<div class="vd-seg"><span>${label}</span><div class="vd-stack">${g.versions.filter(v => v.votes).map(v => `<i style="width:${100 * v.votes / tot}%;background:${COLORS[v.idx]}" title="${esc(a.V[v.idx].label)}: ${Math.round(100 * v.votes / tot)}%"></i>`).join('')}</div><em>${g.n}</em></div>`;
    };
    const metric = a.split ? '<b>Split</b><span>each audience wants a different version</span>'
      : a.fanPick && a.newPick ? '<b>Agree</b><span>followers and new listeners pick the same</span>'
      : `<b>${seg.followers.n}</b><span>follower${seg.followers.n === 1 ? '' : 's'} reviewed so far</span>`;
    const means = a.fanPick && a.newPick
      ? `Followers pick “${esc(a.V[a.fanPick.idx].label)}” (${Math.round(100 * a.fanPick.votes / seg.followers.totalVotes)}%), new listeners pick “${esc(a.V[a.newPick.idx].label)}” (${Math.round(100 * a.newPick.votes / seg.newcomers.totalVotes)}%).`
      : 'We compare at least 3 reviews from your followers with at least 3 from new listeners.';
    const todo = a.split ? `“${esc(a.V[a.newPick.idx].label)}” grows your audience; “${esc(a.V[a.fanPick.idx].label)}” keeps your core.` : a.fanPick && a.newPick ? 'A safe pick: it works for both.' : 'Share the fan link outside your followers too.';
    const legend = `<div class="vd-legend">${a.V.map(v => `<span><i style="background:${COLORS[v.idx]}"></i>${esc(v.label)}</span>`).join('')}</div>`;
    return `<article class="vd-card vdc-seg"><header><span class="vd-ic" aria-hidden="true">🧭</span><h3>Your fans vs new ears</h3></header>
      <div class="vd-metric">${metric}</div><div class="vd-viz">${bar(seg.followers, 'Followers')}${bar(seg.newcomers, 'New listeners')}${legend}</div>
      <p class="vd-means">${means}</p><p class="vd-do">${todo}</p></article>`;
  }
  // ---------- section by section ----------
  function secCard(a) {
    if (!a.rows.length) return `<div class="vd-secempty"><span aria-hidden="true">🧩</span><div><b>Compare section by section</b>
      <span>Mark Intro, Verse, Chorus… on each version’s chart below and HypeMap compares the same part across versions.</span></div>
      <a class="btn ghost" href="#versions">Mark sections</a></div>`;
    const head = `<div class="vs-h"></div>${a.V.map(v => `<div class="vs-h"><i style="background:${COLORS[v.idx]}"></i>${esc(v.label)}</div>`).join('')}`;
    const body = a.rows.map(r => {
      const vals = r.cells.map(c => (c ? c.love : -1)), best = Math.max(...vals);
      return `<div class="vs-n">${esc(r.name)}</div>${r.cells.map((c, i) => !c ? `<div class="vs-c none"><em class="vs-l"><i style="background:${COLORS[a.V[i].idx]}"></i>${esc(a.V[i].label)}</em>–</div>`
        : `<div class="vs-c${c.love === best && vals.filter(x => x >= 0).length > 1 ? ' best' : ''}"><em class="vs-l"><i style="background:${COLORS[c.v]}"></i>${esc(a.V[c.v].label)}</em><b>${c.love.toFixed(2)}</b><small>🔥 per fan every 10 s</small><span>${Math.round(c.kept * 100)}% stay · ${fmt(c.a)}–${fmt(c.b)}</span></div>`).join('')}`;
    }).join('');
    return `<article class="vd-card vdc-sections"><header><span class="vd-ic" aria-hidden="true">🧩</span><h3>Section by section</h3></header>
      <div class="vd-sectable" style="--n:${a.V.length}">${head}${body}</div>
      <p class="vd-means">How many 🔥 each fan taps, on average, every 10 seconds of that part, and how many fans are still there at its end. The brightest cell in each row is the best version of that part.</p>
      ${a.steal ? `<p class="vd-do">Try the ${esc(a.steal.row.name.toLowerCase())} from “${esc(a.V[a.steal.best.v].label)}” in “${esc(a.win.label)}”.</p>` : ''}</article>`;
  }

  // ---------- render ----------
  function render() {
    if (!data || !data.versions) return;
    const a = analyse();
    if (!a.n) {
      box.innerHTML = `<div class="vd-head"><p class="vd-kicker">The verdict</p><h2 id="vdTitle">Waiting for the first fans</h2>
        <p class="vd-lead">Share the fan link or put the QR on screen. After about 10 fans you get a first read; after 30, a verdict you can trust.</p></div>`;
      return;
    }
    const steps = plan(a), meter = { early: 1, close: 2, good: 3, strong: 4 }[a.level];
    const levelName = { early: 'Too early', close: 'Too close', good: 'Clear', strong: 'Strong' }[a.level];
    const head = a.level === 'strong' || a.level === 'good'
      ? `Release “${esc(a.win.label)}”.`
      : a.level === 'close' ? `“${esc(a.win.label)}” is ahead, but it’s close.` : `“${esc(a.win.label)}” is leading early.`;
    const ratio = a.rs.share ? a.ws.share / a.rs.share : null;
    const lead = `${pct(a.ws.share)} of fans ranked it first${ratio && ratio >= 1.5 ? `, ${ratio.toFixed(1)}× the next version` : ''}, and they stayed for ${pct(a.win.completion)} of it.`;
    const trust = data.trust || { share: 100, excluded: 0, total: a.n };
    const ratingOf = v => { const s = stats && stats.versions && stats.versions.find(x => x.idx === v.idx); return s && s.overall ? s.overall.mean : null; };
    const posShare = ns => ns && ns.total ? ns.positive / ns.total : null;

    // 1. preference with 95% intervals
    const prefRows = a.V.slice().sort((x, y) => y.votes - x.votes).map(v => {
      const s = (stats && stats.votes && stats.votes.shares[v.idx]) || { share: a.total ? v.votes / a.total : 0, low: null, high: null };
      return `<div class="vd-pref"><span>${esc(v.label)}</span><div class="vd-track"><i style="width:${s.share * 100}%;background:${COLORS[v.idx]}"></i>
        ${s.low != null ? `<b class="vd-ci" style="left:${s.low * 100}%;width:${(s.high - s.low) * 100}%"></b>` : ''}</div><em>${pct(s.share)}</em></div>`;
    }).join('');
    // 2. attention: retention lines
    const W = 260, H = 64;
    const ret = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${a.V.map(v => {
      const r = v.retention || [], st = W / Math.max(1, r.length - 1);
      return `<polyline points="${r.map((x, i) => `${(i * st).toFixed(1)},${(H - 4 - x * (H - 10)).toFixed(1)}`).join(' ')}" fill="none" stroke="${COLORS[v.idx]}" stroke-width="2.2" vector-effect="non-scaling-stroke" opacity="${v === a.win ? 1 : .55}"/>`;
    }).join('')}</svg>`;
    const lowest = a.V.slice().sort((x, y) => x.completion - y.completion)[0];
    // 3. peak: winner's love curve with the clip
    const peak = spark(smooth(a.win.love || []), { color: '#ff4d6d', band: a.win.bestClip ? [a.win.bestClip.start, a.win.bestClip.end, 'rgba(255,209,102,.16)'] : null, dur: a.win.duration || (a.win.love || []).length });
    // 4. weak spot
    const z = a.winZone || a.worst;
    const weak = z ? spark(smooth(z.v.drop || []), { color: '#4dabff', band: [z.start, z.end, 'rgba(77,171,255,.18)'], dur: z.v.duration || (z.v.drop || []).length }) : '';
    // 5. words
    const words = stats ? (stats.noteStats || []).filter(s => s.total).map(s => `<div class="vd-sent"><span>${esc(a.V[s.v].label)}</span>
      <div class="vd-track"><i style="width:${(s.positive / s.total) * 100}%;background:#34d399"></i><i style="width:${(s.negative / s.total) * 100}%;background:#ff4d6d"></i></div><em>${s.total}</em></div>`).join('') : '';
    const winPos = posShare(a.winNotes);
    // 6. trust & sample
    const sample = a.n >= 30 ? ['Solid sample', 'enough fans to trust the call'] : a.n >= 10 ? ['Growing', `aim for 30 (${30 - a.n} more)`] : ['Small', `aim for 30 (${30 - a.n} more)`];

    const card = (cls, icon, title, metric, viz, means, todo) => `<article class="vd-card vdc-${cls}">
      <header><span class="vd-ic" aria-hidden="true">${icon}</span><h3>${title}</h3></header>
      <div class="vd-metric">${metric}</div><div class="vd-viz">${viz}</div>
      <p class="vd-means">${means}</p>${todo ? `<p class="vd-do">${todo}</p>` : ''}</article>`;

    box.innerHTML = `
      <div class="vd-head lvl-${a.level}">
        <p class="vd-kicker">The verdict · ${a.n} authentic fan${a.n === 1 ? '' : 's'}</p>
        <h2 id="vdTitle">${head}</h2>
        <p class="vd-lead">${esc(lead)}</p>
        <div class="vd-conf" role="img" aria-label="Confidence: ${levelName}">
          <div class="vd-meter">${[1, 2, 3, 4].map(i => `<i class="${i <= meter ? 'on' : ''}"></i>`).join('')}</div>
          <p><b>Confidence: ${levelName}.</b> ${a.levelText.replace(/^[^.:]+[.:]\s*/, '')}</p>
        </div>
      </div>
      <div class="vd-plan">
        <h3>What to do next</h3>
        <ol>${steps.map(([ic, t, d]) => `<li><span class="vd-step" aria-hidden="true">${ic}</span><div><b>${esc(t)}</b><span>${esc(d)}</span></div></li>`).join('')}</ol>
      </div>
      <div class="vd-grid">
        ${card('pref', '🏆', 'Which version fans want', `<b>${pct(a.ws.share)}</b><span>ranked “${esc(a.win.label)}” first</span>`, prefRows,
          `The thin bar on each line is the 95% range: where the real share most likely sits if many more fans listened.`,
          a.level === 'strong' || a.level === 'good' ? 'The ranges don’t overlap much: this is a real preference, not luck.' : 'The ranges overlap: keep collecting before you decide.')}
        ${card('ret', '🎧', 'Who stays to the end', `<b>${pct(a.win.completion)}</b><span>of “${esc(a.win.label)}” heard on average</span>`, ret,
          `Each line is how many fans are still listening, second by second.${lowest !== a.win ? ` “${esc(lowest.label)}” loses the most (${pct(1 - lowest.completion)} gone before the end).` : ''}`,
          lowest !== a.win && lowest.dropZones && lowest.dropZones[0] ? `If you keep parts of “${esc(lowest.label)}”, skip ${fmt(lowest.dropZones[0].start)}–${fmt(lowest.dropZones[0].end)}.` : '')}
        ${card('peak', '🔥', 'The moment they love', a.win.bestClip ? `<b>${fmt(a.win.bestClip.start)}–${fmt(a.win.bestClip.end)}</b><span>of “${esc(a.win.label)}”</span>` : '<b>–</b>', peak,
          `🔥 taps over time for the winner; the highlighted part is the 15 seconds with the most.`, 'Use it for the teaser, the hook of the video, the pre-save ad.')}
        ${card('weak', '✂️', 'Where you lose them', z ? `<b>${fmt(z.start)}–${fmt(z.end)}</b><span>of “${esc(z.v.label)}” · ${z.drops} fans</span>` : '<b>None</b><span>no clear drop-off</span>', weak || '<p class="muted small">No section where many fans tune out.</p>',
          z ? `💤 taps and fans leaving, second by second. Most of it happens in the highlighted part.` : 'Fans keep listening the whole way through.',
          z ? 'Shorten it, add a change (drums, a vocal ad-lib), or bring the next part forward.' : '')}
        ${card('words', '💬', 'In their words', winPos != null ? `<b>${pct(winPos)}</b><span>positive about “${esc(a.win.label)}”</span>` : '<b>–</b><span>no comments yet</span>', words || '<p class="muted small">Comments appear here as fans pin them.</p>',
          a.quote ? `“${esc(a.quote.text)}” <span class="muted">a fan at ${fmt(a.quote.t)}</span>` : 'Green is what fans liked, red what they didn’t, per version.', '')}
        ${card('trust', '🛡️', 'Data you can trust', `<b>${trust.share}%</b><span>authentic · ${sample[0].toLowerCase()}</span>`,
          `<div class="vd-trust"><div class="vd-track"><i style="width:${trust.share}%;background:#34d399"></i></div><small>${a.n} authentic of ${trust.total} reviews</small></div>`,
          `Rushed or careless reviews (heard too little, same rating for everything, contradictions) are left out of every number above.`,
          `${sample[0]}: ${sample[1]}.`)}
        ${segCard(a)}
      </div>
      ${secCard(a)}`;
    if (window.HMFx && !box.dataset.fx) { box.dataset.fx = '1'; requestAnimationFrame(() => HMFx.reveal('#verdict .vd-card', { stagger: 60 })); }
  }
})();
