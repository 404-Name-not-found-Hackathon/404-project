// "Who's listening" on the artist dashboard (under the verdict). Data: GET /api/tests/:id/audience (lib/listeners.js).
// - the mix of listener types: 🎯 hitmakers (call the winner more often than other listeners), 💎 mavericks,
//   🎧 balanced, 🌱 new ears, plus 💛 superfans and genre ears ("Lo-fi ears": listeners that genre defines)
// - the hit forecast: the vote with each review weighted by the listener's track record
// - how each genre's ears vote, each review weighted by how much that genre defines the listener
// - voices to watch, and the track's genres (editable)
// - "View the dashboard as": ?who=<lens> narrows every number on the page to one kind of listener
(() => {
  const $ = id => document.getElementById(id);
  const testId = location.pathname.split('/').pop();
  const params = new URLSearchParams(location.search), key = params.get('key') || '', who = params.get('who') || '';
  const q = `key=${encodeURIComponent(key)}${params.get('all') === '1' ? '&all=1' : ''}`;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = x => `${Math.round((x || 0) * 100)}%`;
  const COLORS = ['#c084fc', '#34d399', '#fb923c'];
  const TYPE_COLOR = { hitmaker: '#ffd166', maverick: '#4dabff', balanced: '#8b8ba3', new: '#34d399' };
  const host = $('overview'); if (!host) return;
  const box = document.createElement('section');
  box.className = 'aud'; box.id = 'audience'; box.setAttribute('aria-labelledby', 'audTitle');
  const after = () => { const v = $('verdict'); if (v && v.parentNode === host) v.after(box); else host.prepend(box); if (top.isConnected || who) host.prepend(top); };
  // in a lens, a bar at the very top says whose numbers the whole page shows
  const top = document.createElement('div'); top.className = 'aud-top';
  after();
  let rep = null, labels = [], editing = false, timer = 0;

  async function load() {
    try { const r = await fetch(`/api/tests/${testId}/audience?${q}`); if (!r.ok) return; rep = await r.json(); labels = rep.labels; render(); } catch { /* the rest of the dashboard still works */ }
  }
  // new reviews arrive: refresh with the rest of the dashboard
  document.addEventListener('hm:data', () => { clearTimeout(timer); timer = setTimeout(load, 400); });

  const link = lens => { const p = new URLSearchParams(location.search); if (lens) p.set('who', lens); else p.delete('who'); return `${location.pathname}?${p}${location.hash}`; };
  const lensOf = k => rep.lenses.find(l => l.key === k);
  const bars = (shares, win) => `<div class="aud-bars">${shares.map((s, v) => `<div class="aud-bar${v === win ? ' win' : ''}">
      <span class="aud-bl">${esc(labels[v])}</span><span class="aud-track"><i style="width:${Math.round(s * 100)}%;background:${COLORS[v % 3]}"></i></span><b>${pct(s)}</b></div>`).join('')}</div>`;

  function banner() {
    if (!who || !rep) return '';
    const l = lensOf(who), name = l ? `${l.emoji} ${l.label}` : who;
    return `<div class="aud-banner" role="status"><span>Viewing the whole dashboard as <b>${esc(name)}</b>: ${l ? l.n : 0} of ${rep.total} reviews.</span>
      <a class="aud-clear" href="${esc(link(null))}">Show everyone</a></div>`;
  }

  function mix() {
    const types = ['hitmaker', 'balanced', 'maverick', 'new'], total = Math.max(1, rep.total);
    return `<div class="aud-mix" role="img" aria-label="${types.map(k => `${rep.mix[k]} ${rep.archetypes[k].label}`).join(', ')}">
      ${types.filter(k => rep.mix[k]).map(k => `<i style="flex:${rep.mix[k]};background:${TYPE_COLOR[k]}" title="${esc(rep.archetypes[k].label)}: ${rep.mix[k]}"></i>`).join('')}</div>
      <ul class="aud-types">${types.map(k => { const a = rep.archetypes[k];
        return `<li><span class="aud-dot" style="background:${TYPE_COLOR[k]}"></span><div><b>${a.emoji} ${esc(a.label)} <em>${rep.mix[k]}</em></b><small>${esc(a.text)}</small></div></li>`; }).join('')}</ul>`;
  }

  function forecast() {
    const f = rep.forecast, c = rep.crowd, h = rep.hitmakers;
    if (f.winner == null) return `<div class="aud-card"><h4>🔮 Hit forecast</h4><p class="aud-empty">No votes yet.</p></div>`;
    let head, note;
    if (h.n) {
      const agree = Math.round(h.shares[h.winner] * h.n);
      head = `${h.n === 1 ? 'Your hitmaker picks' : agree === h.n ? `All ${h.n} hitmakers pick` : `${agree} of your ${h.n} hitmakers pick`} <span style="color:${COLORS[h.winner % 3]}">${esc(labels[h.winner])}</span>`;
      note = h.winner === c.winner ? `Same pick as the crowd (${esc(labels[c.winner])}, ${pct(c.shares[c.winner])}). When the people who usually call it agree with everyone else, that is a strong sign.`
        : `The crowd leans to ${esc(labels[c.winner])} (${pct(c.shares[c.winner])}). The listeners with the best record disagree: worth a second listen before you decide.`;
    } else {
      head = `Forecast: <span style="color:${COLORS[f.winner % 3]}">${esc(labels[f.winner])}</span>`;
      note = rep.judges ? `No proven hitmaker on this track yet. Each vote is weighted by its listener's record (${rep.judges} listener${rep.judges === 1 ? ' has' : 's have'} one).`
        : 'Nobody here has reviewed enough other tracks yet to have a record. For now this is the plain vote.';
    }
    return `<div class="aud-card aud-fc"><h4>🔮 Hit forecast</h4><p class="aud-big">${head}</p>
      <p class="aud-sub">The bars weigh every vote by its listener's record: someone who calls the winner twice as often as a typical listener counts twice.</p>
      ${bars(f.shares, f.winner)}<p class="aud-note">${note}</p></div>`;
  }

  function genres() {
    const all = rep.allGenres || [], lab = Object.fromEntries(all.map(g => [g.key, g.label]));
    const track = rep.trackGenres.length ? rep.trackGenres.map(g => `<span class="aud-g">${esc(lab[g] || g)}</span>`).join('') : '<span class="aud-muted">none yet</span>';
    const editor = editing ? `<div class="aud-gpick" role="group" aria-label="Genres of this track (up to 3)">${all.map(g =>
      `<button type="button" class="aud-gb${rep.trackGenres.includes(g.key) ? ' on' : ''}" data-g="${esc(g.key)}" aria-pressed="${rep.trackGenres.includes(g.key)}">${esc(g.label)}</button>`).join('')}</div>` : '';
    const rows = rep.genres.length ? rep.genres.map(g => `<div class="aud-gr">
        <div class="aud-gh"><b>${esc(g.label)} ears</b>${g.own ? '<span class="aud-tag">this track</span>' : ''}<small>${g.n} listener${g.n === 1 ? '' : 's'}${g.weight ? ` · worth ${Math.round(g.weight * 10) / 10} votes` : ''}</small></div>
        ${g.winner != null && g.weight > 0 ? `<div class="aud-gv"><span style="color:${COLORS[g.winner % 3]}">${esc(labels[g.winner])}</span> ${pct(g.shares[g.winner])}</div>
          <span class="aud-track sm">${g.shares.map((s, v) => `<i style="width:${Math.round(s * 100)}%;background:${COLORS[v % 3]}"></i>`).join('')}</span>` : '<div class="aud-gv aud-muted">no one yet</div>'}
      </div>`).join('') : '<p class="aud-empty">Pick the track’s genres to see how each genre’s listeners vote.</p>';
    return `<div class="aud-card"><h4>🎼 Genre ears</h4>
      <p class="aud-sub">Each vote counts as much as the genre shapes that listener: what they listen to and love on HypeMap, their favourite genres and the artists they follow.</p>
      ${rows}
      <div class="aud-tg"><span>This track:</span>${track}<button type="button" class="aud-link" id="audEdit">${editing ? 'Done' : 'Change'}</button>${!rep.ownGenres && rep.trackGenres.length ? '<small class="aud-muted">from your profile</small>' : ''}</div>${editor}</div>`;
  }

  function voices() {
    if (!rep.voices.length) return '';
    return `<div class="aud-card aud-voices"><h4>👂 Voices to watch</h4><ul>${rep.voices.map(x => { const a = rep.archetypes[x.archetype];
      return `<li><span class="aud-av" style="border-color:${TYPE_COLOR[x.archetype]}" aria-hidden="true">${x.name ? esc(x.name.charAt(0).toUpperCase()) : a.emoji}</span>
        <div><b>${esc(x.name || 'Anonymous')}</b><small>${a.emoji} ${esc(a.one)}${x.early ? ' · calls it early' : ''}${x.superfan ? ' · 💛 superfan' : ''} · called ${x.record.hits} of ${x.record.judged}${x.genres.length ? ` · ${esc(x.genres.join(', '))}` : ''}</small></div>
        <span class="aud-pick" style="color:${COLORS[x.pick % 3]}">${esc(labels[x.pick])}</span></li>`; }).join('')}</ul></div>`;
  }

  function lenses() {
    const chip = (k, text, n) => { const on = (who || '') === (k || ''), off = !on && k && !n;
      return off ? `<span class="aud-chip off" aria-disabled="true">${text} <em>0</em></span>`
        : `<a class="aud-chip${on ? ' on' : ''}" href="${esc(link(k))}"${on ? ' aria-current="true"' : ''}>${text}${n != null ? ` <em>${n}</em>` : ''}</a>`; };
    return `<nav class="aud-lens" aria-label="View the dashboard as"><span>View the dashboard as</span>
      ${chip('', 'Everyone', rep.total)}${rep.lenses.map(l => chip(l.key, `${l.emoji} ${esc(l.label)}`, l.n)).join('')}</nav>`;
  }

  function render() {
    if (!rep) return;
    top.innerHTML = banner(); top.hidden = !who;
    box.innerHTML = `<div class="aud-head"><h3 id="audTitle">Who’s listening</h3>
        <p>Every reviewer gets a profile from their other reviews on HypeMap: how often they call the winning version, and which genres define their taste. This track’s own votes never count in their profile.</p></div>
      ${mix()}${lenses()}<div class="aud-grid">${forecast()}${genres()}</div>${voices()}`;
    const ed = $('audEdit'); if (ed) ed.onclick = () => { editing = !editing; render(); };
    box.querySelectorAll('.aud-gb').forEach(b => { b.onclick = () => toggleGenre(b.dataset.g); });
  }

  async function toggleGenre(g) {
    let list = rep.trackGenres.slice();
    list = list.includes(g) ? list.filter(x => x !== g) : [...list, g];
    if (list.length > 3) { if (window.HM) HM.toast('Up to 3 genres'); return; }
    const r = await fetch(`/api/tests/${testId}/genres?key=${encodeURIComponent(key)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ genres: list }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { if (window.HM) HM.toast(d.error || 'Could not save the genres'); return; }
    await load();
  }

  load();
  // the verdict box may be created after us: keep "Who's listening" right under it
  if (!$('verdict')) new MutationObserver((_, o) => { if ($('verdict')) { after(); o.disconnect(); } }).observe(host, { childList: true });
})();
