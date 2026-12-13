// AI setup assistant page: prompt -> plan (cards the artist can edit or untick) -> apply. API: /api/assistant/plans
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const show = (id, on = true) => $(id).classList.toggle('hidden', !on);
let plan = null, myShows = [];

async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, data: data || {} };
}
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2500);
}

const EXAMPLES = [
  ['🎧 Test a new single', 'I have 3 mixes of my new single "Neon Rain": Original, Radio edit, Acoustic. Anyone with the link can listen, max 500 listens.'],
  ['🔒 Followers only', 'Make a preview of "Glass Heart" with 2 versions, only for my followers, first 200 fans.'],
  ['🎤 Show + free tickets', 'I play at Hala 7 on 20 Dec. Set up reviews for the show and offer 10 free tickets for 100 points.'],
  ['🇷🇴 În română', 'Am 2 variante pentru piesa "Fără semnal", doar pentru urmăritori, maxim 300 de ascultări. Cânt la Control pe 18 decembrie, vreau 5 bilete gratuite.'],
];

// ---------- start ----------
async function boot() {
  const me = await api('/api/me');
  if (!me.data.user || me.data.user.role !== 'artist') return show('needLogin');
  const shows = await api('/api/me/concerts');
  myShows = shows.ok ? shows.data : [];
  const id = new URLSearchParams(location.search).get('plan');
  if (id) {
    const r = await api(`/api/assistant/plans/${encodeURIComponent(id)}`);
    if (r.ok) return render(r.data);
    toast('That plan was not found');
  }
  show('ask');
  $('prompt').focus();
}
$('examples').innerHTML = EXAMPLES.map(([l], i) => `<button type="button" class="chip ghost" data-i="${i}">${esc(l)}</button>`).join('');
$('examples').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  $('prompt').value = EXAMPLES[+b.dataset.i][1]; $('prompt').dispatchEvent(new Event('input')); $('prompt').focus();
};
$('prompt').oninput = () => { $('count').textContent = $('prompt').value.length; };

// "thinking" steps while the plan is made: they advance on a timer and the last one waits for the answer
const STEPS = ['Reading your request', 'Looking at your previews, shows and followers', 'Choosing the settings', 'Writing your plan'];
const REFINE_STEPS = ['Reading your change', 'Updating the plan', 'Checking every setting'];
let stepTimer = null, slowTimer = null;
function startThinking(steps) {
  $('steps').innerHTML = steps.map(t => `<li>${esc(t)}…</li>`).join('');
  const items = [...$('steps').children]; let i = 0;
  items[0].classList.add('on');
  clearInterval(stepTimer);
  stepTimer = setInterval(() => {
    if (i >= items.length - 1) return clearInterval(stepTimer);
    items[i].classList.remove('on'); items[i].classList.add('done'); i++; items[i].classList.add('on');
  }, 1100);
  // the server waits up to 25 s for the AI, then answers with the rules plan: say so instead of a silent wait
  $('slow').classList.add('hidden'); clearTimeout(slowTimer);
  slowTimer = setTimeout(() => $('slow').classList.remove('hidden'), 9000);
  show('thinking');
}
function stopThinking() { clearInterval(stepTimer); clearTimeout(slowTimer); $('slow').classList.add('hidden'); show('thinking', false); }

async function requestPlan(body, steps) {
  startThinking(steps);
  const r = await api('/api/assistant/plans', { method: 'POST', body: JSON.stringify(body) });
  stopThinking();
  return r;
}

$('askForm').onsubmit = async e => {
  e.preventDefault();
  $('askMsg').textContent = '';
  show('ask', false);
  const r = await requestPlan({ prompt: $('prompt').value }, STEPS);
  if (!r.ok) { show('ask'); $('askMsg').textContent = r.data.error || 'Something went wrong. Try again.'; return; }
  history.replaceState(null, '', r.data.url);
  render(r.data);
};

// talk to the plan: "make it 500 listens", "drop the tickets"
const QUICK = ['Make it followers only', 'No listen limit', 'Drop the tickets', 'Add a third version'];
$('quick').innerHTML = QUICK.map(q => `<button type="button" class="chip ghost">${esc(q)}</button>`).join('');
$('quick').onclick = e => { const b = e.target.closest('button'); if (b) { $('refine').value = b.textContent; $('refineForm').requestSubmit(); } };
$('refineForm').onsubmit = async e => {
  e.preventDefault();
  const change = $('refine').value.trim(); if (change.length < 3) return $('refine').focus();
  show('planBox', false); window.scrollTo(0, 0);
  const r = await requestPlan({ prompt: change, refine: plan.id }, REFINE_STEPS);
  if (!r.ok) { show('planBox'); toast(r.data.error || 'Could not update the plan'); return; }
  $('refine').value = '';
  history.replaceState(null, '', r.data.url);
  render(r.data);
};

// ---------- plan ----------
const TYPE = {
  create_preview: ['🎧', 'New preview'], update_preview: ['✏️', 'Change a preview'], create_concert: ['🎤', 'New show'],
  create_reward: ['🎟️', 'Free-ticket offer'], update_profile: ['👤', 'Your bio'],
};
const field = (label, html, hint = '') => `<label class="as-f"><span>${esc(label)}${hint ? ` <i class="muted">${esc(hint)}</i>` : ''}</span>${html}</label>`;
const input = (k, v, attrs = '') => `<input data-k="${k}" value="${esc(v ?? '')}" ${attrs}>`;

function showOptions(a) {
  const own = plan.actions.filter(x => x.type === 'create_concert').map(x => [x.ref, `New show: ${x.venue || '(venue)'}${x.date ? `, ${x.date}` : ''}`]);
  const existing = myShows.map(c => [c.id, `${c.venue}${c.date ? `, ${c.date}` : ''}`]);
  return [['', 'Not linked to a show'], ...own, ...existing]
    .map(([v, l]) => `<option value="${esc(v)}" ${String(a.concertRef || '') === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
}

function card(a, i) {
  const [icon, name] = TYPE[a.type] || ['•', a.type];
  let body = '';
  if (a.type === 'create_preview') {
    body = field('Track title', input('title', a.title, 'maxlength="120"'))
      + field('Versions', `<select data-k="versions">${[2, 3].map(n => `<option ${a.versions === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`)
      + field('Your names for the versions', `<div class="as-labels">${a.labels.map((l, k) => `<input data-k="labels" data-n="${k}" value="${esc(l)}" maxlength="60">`).join('')}</div>`, 'fans never see these')
      + field('Who can listen', `<select data-k="visibility"><option value="link" ${a.visibility === 'link' ? 'selected' : ''}>Anyone with the link</option><option value="followers" ${a.visibility === 'followers' ? 'selected' : ''}>Only my followers</option></select>`)
      + field('Listen limit', input('maxListens', a.maxListens, 'type="number" min="1" max="10000" placeholder="no limit"'), 'empty = no limit')
      + field('Question at the end', input('question', a.question, 'maxlength="200"'));
  } else if (a.type === 'update_preview') {
    body = `<p class="muted small">Preview: <b>${esc(a.previewTitle)}</b></p>`
      + ('title' in a ? field('New title', input('title', a.title, 'maxlength="120"')) : '')
      + ('visibility' in a ? field('Who can listen', `<select data-k="visibility"><option value="link" ${a.visibility === 'link' ? 'selected' : ''}>Anyone with the link</option><option value="followers" ${a.visibility === 'followers' ? 'selected' : ''}>Only my followers</option></select>`) : '')
      + ('maxListens' in a ? field('Listen limit', input('maxListens', a.maxListens, 'type="number" min="1" max="10000" placeholder="no limit"'), 'empty = no limit') : '');
  } else if (a.type === 'create_concert') {
    body = field('Venue', input('venue', a.venue, 'maxlength="120"'))
      + field('Date', input('date', a.date, 'maxlength="40" placeholder="e.g. Sat 20 Dec"'))
      + field('Setlist', `<textarea data-k="setlist" rows="4" placeholder="One song per line">${esc(a.setlist.join('\n'))}</textarea>`, a.setlist.length ? '' : 'add the songs you play');
  } else if (a.type === 'create_reward') {
    body = field('Title', input('title', a.title, 'maxlength="100"'))
      + `<div class="as-row">${field('Cost (points)', input('cost', a.cost, 'type="number" min="20" max="1000"'))}${field('Tickets', input('stock', a.stock, 'type="number" min="1" max="500"'))}</div>`
      + field('For the show', `<select data-k="concertRef">${showOptions(a)}</select>`)
      + field('Description', input('description', a.description, 'maxlength="280"'));
  } else if (a.type === 'update_profile') {
    body = field('Bio', `<textarea data-k="bio" rows="3" maxlength="280">${esc(a.bio)}</textarea>`);
  }
  return `<article class="as-card" data-i="${i}">
    <header><label class="as-check"><input type="checkbox" class="inc" checked aria-label="Include: ${esc(name)}"><span>${icon} ${esc(name)}</span></label></header>
    ${a.why ? `<p class="as-why">💡 ${esc(a.why)}</p>` : ''}
    <div class="as-fields">${body}</div>
  </article>`;
}

function render(p) {
  plan = p;
  ['ask', 'thinking', 'needLogin'].forEach(id => show(id, false));
  if (p.status === 'applied' || p.status === 'discarded') return renderDone(p);
  show('planBox');
  $('planPrompt').innerHTML = `“${esc(p.prompt)}”${(p.changes || []).map(c => `<span class="as-change">→ ${esc(c)}</span>`).join('')}`;
  $('source').textContent = p.source === 'deepseek' ? `✨ AI plan · ${p.model || 'DeepSeek'}` : '⚙️ basic plan, without AI';
  $('source').className = `pill ${p.source === 'deepseek' ? 'live' : 'fol'}`;
  $('summary').textContent = p.summary || '';
  $('notes').innerHTML = [
    p.error ? `<p class="as-note warn">⚠️ ${esc(p.error)}</p>` : '',
    ...(p.questions || []).map(q => `<p class="as-note">❓ ${esc(q)}</p>`),
    ...(p.warnings || []).map(w => `<p class="as-note warn">⚠️ ${esc(w)}</p>`),
  ].join('');
  $('actions').innerHTML = p.actions.length ? p.actions.map(card).join('')
    : '<div class="panel st-empty"><p>Nothing to set up yet. <a href="/assistant">Try again with more details</a>.</p></div>';
  show('applyBar', p.actions.length > 0);
  // cards come in one after the other
  [...document.querySelectorAll('.as-card')].forEach((c, i) => { c.style.setProperty('--d', `${i * 90}ms`); c.classList.add('in'); });
  updateCount();
}
function updateCount() {
  const n = document.querySelectorAll('.as-card .inc:checked').length;
  $('apply').textContent = n ? `Apply ${n} ${n === 1 ? 'setting' : 'settings'}` : 'Nothing selected';
  $('apply').disabled = !n;
}
$('actions').addEventListener('change', e => {
  if (e.target.classList.contains('inc')) { e.target.closest('.as-card').classList.toggle('off', !e.target.checked); updateCount(); }
  if (e.target.dataset.k === 'versions') { // keep one name per version
    const c = e.target.closest('.as-card'), box = c.querySelector('.as-labels'), n = +e.target.value, have = box.querySelectorAll('input');
    if (have.length < n) box.insertAdjacentHTML('beforeend', `<input data-k="labels" data-n="2" value="Version C" maxlength="60">`);
    if (have.length > n) have[have.length - 1].remove();
  }
});

// read the (possibly edited) cards back into actions
function collect() {
  return [...document.querySelectorAll('.as-card')].map(c => {
    const a = { ...plan.actions[+c.dataset.i], include: c.querySelector('.inc').checked };
    for (const el of c.querySelectorAll('[data-k]')) {
      const k = el.dataset.k;
      if (k === 'labels') continue;
      if (k === 'setlist') a.setlist = el.value.split('\n').map(x => x.trim()).filter(Boolean);
      else if (['versions', 'cost', 'stock'].includes(k)) a[k] = Number(el.value);
      else if (k === 'maxListens') a.maxListens = el.value === '' ? null : Number(el.value);
      else if (k === 'concertRef') a.concertRef = el.value || null;
      else a[k] = el.value;
    }
    const labels = [...c.querySelectorAll('[data-k="labels"]')].map(x => x.value);
    if (labels.length) a.labels = labels;
    return a;
  });
}

$('apply').onclick = async () => {
  const actions = collect();
  const noSongs = actions.find(a => a.include && a.type === 'create_concert' && !a.setlist.length);
  if (noSongs) {
    $('applyMsg').textContent = `Add the songs you play at ${noSongs.venue || 'the show'} (one per line), or untick it.`;
    const i = actions.indexOf(noSongs), el = document.querySelector(`.as-card[data-i="${plan.actions.indexOf(plan.actions.find(x => x.ref === noSongs.ref))}"] [data-k="setlist"]`);
    if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
    return;
  }
  $('apply').disabled = true; $('apply').textContent = 'Applying…'; $('applyMsg').textContent = '';
  const r = await api(`/api/assistant/plans/${plan.id}/apply`, { method: 'POST', body: JSON.stringify({ actions }) });
  if (!r.ok) { $('applyMsg').textContent = r.data.error || 'Could not apply. Try again.'; updateCount(); return; }
  renderDone(r.data);
  if ((r.data.results || []).some(x => x.ok) && window.HMShare) HMShare.confetti();
};
$('discard').onclick = async () => {
  if (!confirm('Discard this plan? Nothing will be changed.')) return;
  const r = await api(`/api/assistant/plans/${plan.id}/discard`, { method: 'POST', body: '{}' });
  if (r.ok) renderDone(r.data);
};

// ---------- after applying ----------
const LINKS = { upload: '⬆️ Upload the audio', dashboard: '📊 Dashboard', fans: '🔗 Fan link', studio: '🎟️ See it in the studio', profile: '👤 Your profile' };
function renderDone(p) {
  plan = p;
  show('planBox', false); show('doneBox');
  window.scrollTo(0, 0);
  if (p.status === 'replaced') {
    $('doneEyebrow').textContent = 'Updated'; $('doneTitle').textContent = 'This plan was changed into a newer one';
    $('results').innerHTML = ''; $('next').innerHTML = '<p class="muted">Start again, or find your previews in the studio.</p>'; return;
  }
  if (p.status === 'discarded') {
    $('doneEyebrow').textContent = 'Discarded'; $('doneTitle').textContent = 'Nothing was changed';
    $('results').innerHTML = ''; $('next').innerHTML = `<p class="muted">Your request was: “${esc(p.prompt)}”</p>`; return;
  }
  const res = p.results || [];
  const ok = res.filter(x => x.ok).length;
  $('doneTitle').textContent = ok === res.length ? 'Done! Here’s what changed' : `${ok} of ${res.length} settings applied`;
  $('results').innerHTML = res.map(x => {
    const [icon, name] = TYPE[x.type] || ['•', x.type];
    const links = x.links ? Object.entries(x.links).filter(([k]) => LINKS[k]).map(([k, v]) => `<a class="btn ghost small-btn" href="${esc(v)}">${LINKS[k]}</a>`).join('') : '';
    return `<div class="as-res ${x.ok ? 'ok' : 'bad'}"><b>${x.ok ? '✓' : '✗'} ${icon} ${esc(name)}${x.title ? `: ${esc(x.title)}` : ''}</b>
      ${x.ok ? '' : `<p class="small err">${esc(x.error)}</p>`}
      ${x.links && x.links.code ? `<p class="small muted">Show code for the screen at the venue: <b>${esc(x.links.code)}</b></p>` : ''}
      ${links ? `<div class="as-links">${links}</div>` : ''}</div>`;
  }).join('');
  const needsAudio = res.some(x => x.ok && x.type === 'create_preview');
  $('next').innerHTML = needsAudio
    ? '<b>Next step:</b> upload the audio of each version in the studio. Fans can listen as soon as every version is uploaded.'
    : '<b>All set.</b> Everything is live in your studio.';
}

boot();
