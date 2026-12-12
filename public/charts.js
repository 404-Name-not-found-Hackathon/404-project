// Interactive charts on the artist dashboard (drawing is in dashboard.js):
// - hover: a crosshair and a card with that exact second (🔥, 💤, still listening, fans' comments, best clip / drop zone)
// - click: play from there (dashboard.js); drag: select a part, it loops, and the card sums it up
// - keyboard: focus a chart, ← → move a second (Shift: 5), Enter plays from there, Esc clears
// - comparison chart: a card with every version at that second; chips switch versions on and off
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const COLORS = ['#c084fc', '#34d399', '#fb923c'];
  let data = null, notes = [];
  document.addEventListener('hm:statsdata', e => { notes = (e.detail && e.detail.notes) || []; });
  document.addEventListener('hm:data', e => { data = e.detail; requestAnimationFrame(enhanceAll); });
  // dashboard.js also redraws on resize without a new 'hm:data': enhance whatever charts appear
  const host = document.getElementById('charts');
  if (host) new MutationObserver(() => requestAnimationFrame(enhanceAll)).observe(host, { childList: true });

  function wrap(cv) {
    if (cv.parentElement.classList.contains('cx')) return cv.parentElement;
    const w = document.createElement('div'); w.className = 'cx';
    cv.replaceWith(w); w.appendChild(cv);
    w.insertAdjacentHTML('beforeend', '<div class="cx-sel" hidden></div><div class="cx-line" hidden><i></i></div><div class="cx-tip" role="status" aria-live="polite" hidden></div>');
    return w;
  }

  function enhanceAll() {
    if (!data) return;
    document.querySelectorAll('canvas.chart[data-v]').forEach(cv => enhance(cv, data.versions[+cv.dataset.v]));
    const cmp = $('compare'); if (cmp) enhanceCompare(cmp);
  }

  // ---------- one version ----------
  function enhance(cv, v) {
    if (cv.dataset.cx) return; cv.dataset.cx = '1';
    const w = wrap(cv), line = w.querySelector('.cx-line'), tip = w.querySelector('.cx-tip'), sel = w.querySelector('.cx-sel');
    cv.tabIndex = 0; cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', `${v.label}: fans' taps and how many are still listening, second by second. Arrow keys move, Enter plays.`);
    const n = v.love.length;
    if (data.test.versions[v.idx] && data.test.versions[v.idx].audioUrl !== undefined) sectionBar(w, cv, v);
    let cur = null, dragFrom = null, dragged = false, range = null;
    const secAt = x => Math.max(0, Math.min(n - 1, Math.floor((x / cv.clientWidth) * n)));
    const xOf = s => (s / n) * cv.clientWidth;

    function card(s) {
      const love = v.love[s] || 0, drop = v.drop[s] || 0, keep = Math.round((v.retention[s] || 0) * 100);
      const inClip = v.bestClip && s >= v.bestClip.start && s < v.bestClip.end, zone = (v.dropZones || []).find(z => s >= z.start && s < z.end);
      const said = notes.filter(x => x.v === v.idx && Math.abs(x.t - s) <= 1.5 && (x.text || x.tagLabel));
      const uniq = [...new Map(said.map(x => [(x.text || x.tagLabel).toLowerCase(), x])).values()].slice(0, 2);
      return `<b class="cx-t">${fmt(s)}</b>
        <div class="cx-row"><span>🔥 ${love}</span><span>💤 ${drop}</span><span>🎧 ${keep}% still listening</span></div>
        ${inClip ? '<div class="cx-tag gold">Inside the best clip</div>' : ''}${zone ? `<div class="cx-tag blue">Drop zone · ${zone.drops} fans tuned out</div>` : ''}
        ${uniq.map(x => `<div class="cx-q ${x.sentiment || ''}">“${esc(x.text || x.tagLabel)}”</div>`).join('')}
        <small>${w.classList.contains('editing') ? 'Click to mark a part here' : 'Click to play from here · drag to select'}</small>`;
    }
    function rangeCard(a, b) {
      const love = v.love.slice(a, b + 1).reduce((x, y) => x + y, 0), drop = v.drop.slice(a, b + 1).reduce((x, y) => x + y, 0);
      const k0 = Math.round((v.retention[a] || 0) * 100), k1 = Math.round((v.retention[b] || 0) * 100);
      const all = v.love.reduce((x, y) => x + y, 0) || 1;
      return `<b class="cx-t">${fmt(a)}–${fmt(b + 1)} <span>${b - a + 1}s</span></b>
        <div class="cx-row"><span>🔥 ${love} <em>${Math.round(100 * love / all)}% of all love</em></span><span>💤 ${drop}</span></div>
        <div class="cx-row"><span>🎧 ${k0}% → ${k1}%${k1 < k0 ? ` <em class="neg">−${k0 - k1} pts</em>` : ''}</span></div>
        <small>Looping this part · Esc to stop</small>`;
    }
    function place(x, html) {
      line.hidden = false; line.style.transform = `translateX(${x}px)`;
      tip.hidden = false; tip.innerHTML = html;
      const tw = tip.offsetWidth, W = w.clientWidth;
      tip.style.left = `${Math.max(4, Math.min(W - tw - 4, x + 14 > W - tw ? x - tw - 14 : x + 14))}px`;
    }
    function hide() { if (range) return; line.hidden = true; tip.hidden = true; }
    function show(s) { cur = s; place(xOf(s + 0.5), card(s)); }

    cv.addEventListener('pointermove', e => {
      const x = e.clientX - cv.getBoundingClientRect().left;
      if (dragFrom != null && (e.buttons & 1)) {
        if (Math.abs(x - dragFrom) > 6) dragged = true;
        if (dragged) {
          const a = secAt(Math.min(x, dragFrom)), b = secAt(Math.max(x, dragFrom));
          sel.hidden = false; sel.style.left = `${xOf(a)}px`; sel.style.width = `${xOf(b + 1) - xOf(a)}px`;
          place(xOf(b + 1), rangeCard(a, b)); range = [a, b];
        }
        return;
      }
      if (!range) show(secAt(x));
    });
    cv.addEventListener('pointerdown', e => {
      if (e.button || w.classList.contains('editing')) return;
      dragFrom = e.clientX - cv.getBoundingClientRect().left; dragged = false;
      if (range) { range = null; sel.hidden = true; }
      cv.setPointerCapture && cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointerup', () => {
      if (dragged && range) play(v.idx, range[0], range[1] + 1, true);
      dragFrom = null;
    });
    // a drag is not a click (dashboard.js would play from the release point)
    cv.addEventListener('click', e => { if (dragged) { e.stopPropagation(); dragged = false; } }, true);
    cv.addEventListener('pointerleave', () => { if (dragFrom == null) hide(); });
    cv.addEventListener('blur', hide);
    cv.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault(); const d = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 5 : 1);
        show(Math.max(0, Math.min(n - 1, (cur == null ? 0 : cur) + d)));
      } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (cur == null) show(0); play(v.idx, cur, null); }
      else if (e.key === 'Escape') { range = null; sel.hidden = true; hide(); if (!audio.paused) audio.pause(); }
    });
    cv.addEventListener('focus', () => { if (cur == null) show(0); });
  }

  // ---------- song sections: mark Intro / Verse / Chorus… right on the chart ----------
  const NAMES = ['Intro', 'Verse', 'Pre-chorus', 'Chorus', 'Bridge', 'Drop', 'Outro'];
  const testId = location.pathname.split('/').pop(), key = new URLSearchParams(location.search).get('key') || '';
  async function saveSections(vIdx, list) {
    const r = await fetch(`/api/tests/${testId}/sections?key=${encodeURIComponent(key)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: vIdx, sections: list }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Could not save');
    data.test.versions[vIdx].sections = d.sections;
    document.querySelectorAll('canvas.chart[data-v]').forEach(c => draw(c, 1));
    document.dispatchEvent(new CustomEvent('hm:data', { detail: data })); // the verdict recomputes section by section
    return d.sections;
  }
  function sectionBar(w, cv, v) {
    if (w.nextElementSibling && w.nextElementSibling.classList.contains('cx-secs')) w.nextElementSibling.remove();
    const bar = document.createElement('div'); bar.className = 'cx-secs'; w.insertAdjacentElement('afterend', bar);
    const list = () => (data.test.versions[v.idx].sections || []).slice();
    const paint = () => {
      const editing = w.classList.contains('editing');
      bar.innerHTML = `${list().map((x, i) => `<span class="cx-sec">${esc(x.name)} <small>${fmt(x.at)}</small>${editing ? `<button type="button" data-rm="${i}" aria-label="Remove ${esc(x.name)}">✕</button>` : ''}</span>`).join('')}
        <button type="button" class="cx-mark${editing ? ' on' : ''}">${editing ? '✓ Done' : list().length ? '✎ Edit sections' : '✂ Mark sections'}</button>
        ${editing ? '<span class="cx-hint">Click the chart where a part starts</span>' : ''}`;
    };
    paint();
    bar.addEventListener('click', async e => {
      if (e.target.closest('.cx-mark')) { w.classList.toggle('editing'); paint(); closePick(); return; }
      const rm = e.target.closest('[data-rm]');
      if (rm) { const l = list(); l.splice(+rm.dataset.rm, 1); try { await saveSections(v.idx, l); } catch (err) { alert(err.message); } paint(); }
    });
    // in edit mode, a click on the chart asks for the name of the part that starts there
    let pick = null;
    function closePick() { if (pick) { pick.remove(); pick = null; } }
    cv.addEventListener('click', e => {
      if (!w.classList.contains('editing')) return;
      e.stopPropagation(); closePick();
      const x = e.clientX - cv.getBoundingClientRect().left, at = Math.max(0, Math.min(v.love.length - 1, Math.round((x / cv.clientWidth) * v.love.length)));
      const used = new Set(list().map(s2 => s2.name.toLowerCase())), next = NAMES.find(n2 => !used.has(n2.toLowerCase())) || 'Chorus';
      pick = document.createElement('div'); pick.className = 'cx-pick';
      pick.innerHTML = `<b>Part starting at ${fmt(at)}</b><div>${NAMES.map(n2 => `<button type="button" class="${n2 === next ? 'sug' : ''}" data-n="${n2}">${n2}</button>`).join('')}</div>
        <form><input type="text" maxlength="24" placeholder="Other name" aria-label="Other name"><button type="submit">Add</button></form>`;
      pick.style.left = `${Math.max(4, Math.min(w.clientWidth - 260, x - 20))}px`;
      w.appendChild(pick);
      const add = async name => { closePick(); const l = list().filter(s2 => Math.abs(s2.at - at) >= 1); l.push({ at, name }); try { await saveSections(v.idx, l); } catch (err) { alert(err.message); } paint(); };
      pick.addEventListener('click', ev => { const b = ev.target.closest('[data-n]'); if (b) add(b.dataset.n); });
      pick.querySelector('form').addEventListener('submit', ev => { ev.preventDefault(); const t = ev.target.querySelector('input').value.trim(); if (t) add(t); });
      pick.addEventListener('keydown', ev => { if (ev.key === 'Escape') closePick(); });
      pick.querySelector('.sug').focus();
    }, true);
  }

  // ---------- comparison ----------
  function enhanceCompare(cv) {
    const w = wrap(cv), line = w.querySelector('.cx-line'), tip = w.querySelector('.cx-tip');
    if (!w.previousElementSibling || !w.previousElementSibling.classList.contains('cx-chips')) w.insertAdjacentHTML('beforebegin', '<div class="cx-chips" role="group" aria-label="Show or hide versions"></div>');
    const chips = w.previousElementSibling;
    chips.innerHTML = data.versions.map(v => `<button type="button" class="cx-chip${HMChart.hidden.has(v.idx) ? ' off' : ''}" data-v="${v.idx}" aria-pressed="${!HMChart.hidden.has(v.idx)}">
      <i style="background:${COLORS[v.idx]}"></i>${esc(v.label)}${v.idx === data.winner ? ' 🏆' : ''}</button>`).join('');
    if (cv.dataset.cx) return; cv.dataset.cx = '1';
    chips.addEventListener('click', e => {
      const b = e.target.closest('.cx-chip'); if (!b) return;
      const i = +b.dataset.v, on = HMChart.hidden.has(i);
      if (!on && data.versions.length - HMChart.hidden.size <= 1) return; // keep at least one
      on ? HMChart.hidden.delete(i) : HMChart.hidden.add(i);
      b.classList.toggle('off', !on); b.setAttribute('aria-pressed', String(on)); drawCompare(1);
    });
    cv.style.cursor = 'crosshair'; cv.tabIndex = 0; cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', 'Percent of fans still listening to each version, second by second. Arrow keys move.');
    const pad = 38, maxDur = () => Math.max(1, ...data.versions.map(v => v.duration || v.retention.length));
    let cur = null;
    function show(s) {
      cur = s; const md = maxDur(), x = pad + ((s + 0.5) / md) * (cv.clientWidth - pad);
      const rows = data.versions.filter(v => !HMChart.hidden.has(v.idx) && v.listeners).map(v => ({ v, r: s < v.retention.length ? v.retention[s] : null }))
        .sort((a, b) => (b.r ?? -1) - (a.r ?? -1));
      line.hidden = false; line.style.transform = `translateX(${x}px)`; tip.hidden = false;
      tip.innerHTML = `<b class="cx-t">${fmt(s)}</b>${rows.map(({ v, r }) => `<div class="cx-vrow"><i style="background:${COLORS[v.idx]}"></i><span>${esc(v.label)}</span><b>${r == null ? 'ended' : `${Math.round(r * 100)}%`}</b></div>`).join('')}
        <small>still listening at this second</small>`;
      const tw = tip.offsetWidth, W = w.clientWidth; tip.style.left = `${Math.max(4, Math.min(W - tw - 4, x + 14 > W - tw ? x - tw - 14 : x + 14))}px`;
    }
    cv.addEventListener('pointermove', e => {
      const x = e.clientX - cv.getBoundingClientRect().left - pad, md = maxDur();
      show(Math.max(0, Math.min(md - 1, Math.floor((x / (cv.clientWidth - pad)) * md))));
    });
    const hide = () => { line.hidden = true; tip.hidden = true; };
    cv.addEventListener('pointerleave', hide); cv.addEventListener('blur', hide);
    cv.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault(); const d = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 5 : 1);
      show(Math.max(0, Math.min(maxDur() - 1, (cur == null ? 0 : cur) + d)));
    });
  }
})();
