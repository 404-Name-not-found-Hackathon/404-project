// Statistics panel on the artist dashboard: ratings per criterion (rater-corrected, 95% CI),
// significance tests, fan rankings (Friedman), vote shares with Wilson intervals, and fan comments pinned to seconds.
(() => {
  const $ = id => document.getElementById(id);
  const testId = location.pathname.split('/').pop();
  const key = new URLSearchParams(location.search).get('key') || '';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const pv = p => (p == null ? '–' : p < 0.001 ? '< 0.001' : `= ${p.toFixed(3)}`);
  const pct = x => `${((Math.max(1, Math.min(5, x)) - 1) / 4) * 100}%`;
  let durations = [], lastJson = '';

  function ci(mean, low, high, best) {
    if (mean == null) return '<div class="sci"></div>';
    const lo = low ?? mean, hi = high ?? mean;
    return `<div class="sci ${best ? 'best' : ''}">${[2, 3, 4].map(k => `<span class="axis" style="left:${pct(k)}"></span>`).join('')}
      <span class="range" style="left:${pct(lo)};width:calc(${pct(hi)} - ${pct(lo)})"></span><span class="dot" style="left:${pct(mean)}"></span></div>`;
  }

  // same comment from several fans -> one row with ×count and the time range
  function group(list) {
    const m = new Map();
    for (const n of list) {
      const k = `${n.tag}|${n.text.toLowerCase()}`;
      const g = m.get(k) || { ...n, from: n.t, to: n.t, count: 0 };
      g.from = Math.min(g.from, n.t); g.to = Math.max(g.to, n.t); g.count++; m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.count - a.count || a.from - b.from);
  }

  let busy = false, again = false;
  async function load() {
    if (busy) { again = true; return; }
    busy = true;
    try { await fetchStats(); } finally { busy = false; if (again) { again = false; load(); } }
  }
  async function fetchStats() {
    try {
      if (!durations.length) {
        const t = await (await fetch(`/api/tests/${testId}`)).json();
        durations = (t.versions || []).map(v => v.duration || 0);
      }
      const r = await fetch(`/api/tests/${testId}/stats?key=${encodeURIComponent(key)}${new URLSearchParams(location.search).get('all') === '1' ? '&all=1' : ''}${(() => { const w = new URLSearchParams(location.search).get('who'); return w ? `&who=${encodeURIComponent(w)}` : ''; })()}`);
      if (!r.ok) return;
      const txt = await r.text();
      if (txt === lastJson) return;
      lastJson = txt; render(JSON.parse(txt));
    } catch { /* keep the last render */ }
  }

  function render(d) {
    const V = d.versions, C = d.criteria;
    const sigBest = Object.fromEntries(d.comparisons.map(c => [c.key, c.significant ? c.best : null]));
    const cmp = Object.fromEntries(d.comparisons.map(c => [c.key, c]));
    const table = !C.length ? '<p class="muted">Fans aren’t asked to rate this preview. Turn ratings on in Studio → Edit.</p>' : `
      <div class="stable" style="--cols:${V.length}">
        <div class="sh"></div>${V.map(v => `<div class="sh"><b>${esc(v.label)}</b><span class="muted small">${v.raters} raters</span></div>`).join('')}
        ${C.map(c => `
          <div class="sl"><b>${c.emoji} ${esc(c.label)}</b>${cmp[c.key] && cmp[c.key].test ? `<span class="muted small">${cmp[c.key].significant ? '★ ' : ''}p ${pv(cmp[c.key].test.p)}</span>` : ''}</div>
          ${V.map(v => { const x = v.criteria.find(k => k.key === c.key); const best = sigBest[c.key] === v.idx;
            return `<div class="sc ${best ? 'win' : ''}"><span class="num">${x.adjusted ?? '–'}${x.low != null ? `<small> ±${(x.adjusted - x.low).toFixed(2)}</small>` : ''}${best ? ' ★' : ''}</span>${ci(x.adjusted, x.low, x.high, best)}</div>`; }).join('')}`).join('')}
        <div class="sl total"><b>Overall</b><span class="muted small">Bayesian avg.</span></div>
        ${V.map(v => `<div class="sc total"><span class="num">${v.overall.mean ?? '–'}</span>${ci(v.overall.mean, v.overall.low, v.overall.high, false)}<span class="muted small">ranked score ${v.overall.bayes ?? '–'}</span></div>`).join('')}
      </div>`;

    const votes = d.votes.total ? `
      <div class="vshares">${V.map((v, i) => { const s = d.votes.shares[i];
        return `<div class="vs"><div class="vs-top"><b>${esc(v.label)}</b><span>${Math.round(s.share * 100)}% <span class="muted small">(95% CI ${Math.round(s.low * 100)}–${Math.round(s.high * 100)}%)</span></span></div>
          <div class="vs-track"><span class="vs-ci" style="left:${s.low * 100}%;width:${(s.high - s.low) * 100}%"></span><span class="vs-bar" style="width:${s.share * 100}%"></span></div></div>`; }).join('')}
        <p class="muted small">${d.votes.chiSquare ? `χ² = ${d.votes.chiSquare.x2}, df = ${d.votes.chiSquare.df}, p ${pv(d.votes.chiSquare.p)}: ${d.votes.significant ? 'the vote split is not random.' : 'could still be chance, collect more fans.'}` : ''}</p>
      </div>` : '<p class="muted">No votes yet.</p>';


    const R = d.ranking, PLACE = ['1st', '2nd', '3rd'], PCOL = ['var(--accent)', '#9a9aab', '#4b4b58'], PTXT = ['#0b0b0f', '#0b0b0f', '#f2f2f5'];
    const rankHtml = R && R.count ? `
      <div class="rlist">${[...R.versions].sort((a, b) => (a.avgRank ?? 9) - (b.avgRank ?? 9)).map((v, pos) => {
        const n = v.rankDist.reduce((a, b) => a + b, 0) || 1;
        return `<div class="rrow">
          <div class="vs-top"><b>${pos === 0 ? '🏆 ' : ''}${esc(v.label)}</b><span>avg. place <b>${v.avgRank ?? '–'}</b> · <span class="muted small">${v.firsts}× ranked 1st</span></span></div>
          <div class="rbar" role="img" aria-label="${esc(v.label)}: ${v.rankDist.map((c, i) => `${PLACE[i]} ${Math.round(100 * c / n)}%`).join(', ')}">
            ${v.rankDist.map((c, i) => c ? `<span style="width:${100 * c / n}%;background:${PCOL[i]};color:${PTXT[i]}">${100 * c / n >= 24 ? `${PLACE[i]} ${Math.round(100 * c / n)}%` : 100 * c / n >= 10 ? `${Math.round(100 * c / n)}%` : ''}</span>` : '').join('')}</div>
        </div>`; }).join('')}
        <div class="rlegend">${PLACE.slice(0, V.length).map((l, i) => `<span><i style="background:${PCOL[i]}"></i>${l} place</span>`).join('')}</div>
        <p class="muted small">${R.friedman ? `Friedman test on ${R.friedman.n} full rankings: χ² = ${R.friedman.x2}, df = ${R.friedman.df}, p ${pv(R.friedman.p)}. ${R.significant ? 'Fans agree on the order: it is not random.' : 'The order could still be chance, collect more fans.'}` : `${R.count} full ranking${R.count === 1 ? '' : 's'} so far.`}
        ${esc(R.winnerRule || '')}</p>
      </div>` : '<p class="muted">No rankings yet. Fans rank the versions after listening.</p>';

    const notes = V.map(v => {
      const mine = d.notes.filter(n => n.v === v.idx), ns = d.noteStats[v.idx], dur = durations[v.idx] || Math.max(30, ...mine.map(n => n.t + 2));
      return `<div class="vnotes">
        <div class="vhead"><b>${esc(v.label)}</b><span class="muted small">${ns.total} comments · <span class="pos">${ns.positive} positive</span> · <span class="neg">${ns.negative} negative</span></span></div>
        <div class="timeline">${mine.map(n => `<i class="pin s-${n.sentiment}" style="left:${Math.min(100, (n.t / dur) * 100)}%" title="${fmt(n.t)} ${esc(n.tagLabel || '')} ${esc(n.text)}"></i>`).join('')}
          <span class="tl-start">0:00</span><span class="tl-end">${fmt(dur)}</span></div>
        ${ns.topTags.length ? `<div class="tagline">${ns.topTags.map(t => `<span>${esc(t.label)} · ${t.count}</span>`).join('')}</div>` : ''}
        <div class="nlist">${group(mine).slice(0, 8).map(g => `<div class="nrow"><span class="t">${fmt(g.from)}${g.to - g.from >= 1 ? `–${fmt(g.to)}` : ''}</span><i class="s-${g.sentiment}"></i><span>${g.tagLabel ? `<b>${esc(g.tagLabel)}</b> ` : ''}${esc(g.text)}${g.count > 1 ? ` <span class="xcount">×${g.count}</span>` : ''}</span></div>`).join('')}
          ${group(mine).length > 8 ? `<p class="muted small">+ ${group(mine).length - 8} more</p>` : ''}</div>
      </div>`;
    }).join('');

    // findings go into "Key takeaways" (dashboard.html), the rest into the Ratings and Comments sections
    $('statMeta').textContent = d.raters ? `· ${d.raters} fans rated, ${d.ratingsCount} ratings` : '';
    $('statFindings').innerHTML = d.findings.length ? d.findings.map(f => `<li>${esc(f)}</li>`).join('') : '<li class="muted">Waiting for ratings…</li>';
    document.dispatchEvent(new Event('hm:stats'));
    $('ratingsBody').innerHTML = `
      <div class="panel"><div class="vhead"><h2>⭐ Ratings by criterion</h2><span class="muted small">rater-corrected mean ± 95% CI</span></div>${table}
        <details class="how"><summary>How we compute this</summary>
          <p>Each fan's ratings are standardised (z = (x − μ<sub>fan</sub>) / σ<sub>fan</sub>) and mapped back to the 1–5 scale, so harsh and generous fans count equally.
          Bars show 95% confidence intervals (x̄ ± t<sub>n−1</sub>·s/√n). ★ marks a version that beats the runner-up on that criterion in a Welch t-test (p &lt; 0.05).
          Vote shares use Wilson intervals; the χ² test checks whether the split could be chance. Rankings use a Bayesian average, so a version with few ratings can't win by luck.</p></details></div>
      <div class="rank-grid">
        <div class="panel"><div class="vhead"><h2>🏆 Fan ranking</h2><span class="muted small">every fan puts the versions in order</span></div>${rankHtml}</div>
        <div class="panel"><div class="vhead"><h2>🗳️ Ranked 1st</h2><span class="muted small">with 95% Wilson intervals</span></div>${votes}</div>
      </div>`;
    $('commentsBody').innerHTML = `<div class="panel"><div class="vhead"><h2>💬 Comments on the timeline</h2><span class="muted small">pinned to the second, sentiment-coloured</span></div>${notes}</div>`;
  }

  // dashboard.js owns the single live stream (or the polling fallback) and fires 'hm:update'
  if ($('ratingsBody')) { load(); document.addEventListener('hm:update', load); }
})();
