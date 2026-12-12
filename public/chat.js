// HypeMap AI: a chat pop-up for artists (bottom-right button → panel; full screen on phones).
// Answers stream in and are rendered as safe markdown. When the AI proposes a setup, a plan card appears with
// Apply / Review, using the same /api/assistant/plans endpoints as the /assistant page. No libraries.
(() => {
  if (window.HMChat) return;
  const KEY = 'hm-chat-v1';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/chat.css'; document.head.appendChild(css);

  // ---------- markdown (escaped first, then a small safe subset) ----------
  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]*)\)/g, (_, t, u) => `<a href="${u}"${u.startsWith('/') ? '' : ' target="_blank" rel="noopener"'}>${t}</a>`)
      .replace(/(^|[\s(])(\/(?:studio|assistant|check|feed|live)(?:[\w#?=&/-]*)?)(?=[\s).,!]|$)/g, '$1<a href="$2">$2</a>');
  }
  function md(src) {
    const lines = esc(src).replace(/\r/g, '').split('\n'), out = [];
    let list = null, para = [], code = null, table = null;
    const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join('<br>'))}</p>`); para = []; } };
    const flushList = () => { if (list) { out.push(`<${list.t}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.t}>`); list = null; } };
    const flushTable = () => {
      if (!table) return;
      const rows = table.filter(r => !/^\s*\|?\s*:?-{2,}/.test(r)).map(r => r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => inline(c.trim())));
      out.push(`<div class="hc-tw"><table><thead><tr>${rows[0].map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      table = null;
    };
    const flush = () => { flushPara(); flushList(); flushTable(); };
    for (const line of lines) {
      if (code) { if (/^```/.test(line)) { out.push(`<pre><code>${code.join('\n')}</code></pre>`); code = null; } else code.push(line); continue; }
      if (/^```/.test(line)) { flush(); code = []; continue; }
      if (/^\s*\|.*\|\s*$/.test(line)) { flushPara(); flushList(); (table = table || []).push(line); continue; }
      flushTable();
      let m;
      if (!line.trim()) { flushPara(); flushList(); continue; }
      if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) { flush(); out.push(`<h4>${inline(m[2])}</h4>`); continue; }
      if ((m = /^\s*[-*•]\s+(.*)$/.exec(line))) { flushPara(); if (!list || list.t !== 'ul') { flushList(); list = { t: 'ul', items: [] }; } list.items.push(m[1]); continue; }
      if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) { flushPara(); if (!list || list.t !== 'ol') { flushList(); list = { t: 'ol', items: [] }; } list.items.push(m[1]); continue; }
      if ((m = /^&gt;\s?(.*)$/.exec(line))) { flush(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
      if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue; }
      flushList(); para.push(line);
    }
    if (code) out.push(`<pre><code>${code.join('\n')}</code></pre>`);
    flush();
    return out.join('');
  }

  // ---------- state ----------
  let state = { messages: [], open: false };
  try { const s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (s && Array.isArray(s.messages)) state = s; } catch { /* private mode */ }
  const persist = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ messages: state.messages.slice(-40), open: state.open })); } catch { /* ignore */ } };
  let busy = false, ctrl = null, me = null;

  // ---------- DOM ----------
  const root = document.createElement('div');
  root.className = 'hc';
  root.innerHTML = `
    <button type="button" class="hc-fab" aria-label="Ask HypeMap AI" aria-expanded="false">
      <span class="hc-orb" aria-hidden="true"></span><span class="hc-fab-t">Ask AI</span>
    </button>
    <section class="hc-panel" role="dialog" aria-modal="false" aria-label="HypeMap AI" hidden>
      <header class="hc-head">
        <span class="hc-orb big" aria-hidden="true"></span>
        <div class="hc-title"><b>HypeMap AI</b><small class="hc-sub">Your setup assistant</small></div>
        <button type="button" class="hc-icon hc-new" title="New chat" aria-label="New chat">↺</button>
        <button type="button" class="hc-icon hc-close" title="Close" aria-label="Close">✕</button>
      </header>
      <div class="hc-log" aria-live="polite"></div>
      <form class="hc-form">
        <textarea class="hc-in" rows="1" maxlength="2000" placeholder="Ask anything or say what to set up…" aria-label="Message"></textarea>
        <button type="submit" class="hc-send" aria-label="Send">↑</button>
      </form>
      <p class="hc-foot">AI can make mistakes. Nothing changes until you press Apply.</p>
    </section>`;
  const $ = s => root.querySelector(s);
  const fab = $('.hc-fab'), panel = $('.hc-panel'), log = $('.hc-log'), form = $('.hc-form'), input = $('.hc-in'), sendBtn = $('.hc-send');

  const SUGGEST = [
    ['🎚️', 'Test a new track', 'Vreau să testez o piesă nouă cu 3 versiuni, doar pentru urmăritorii mei'],
    ['🎟️', 'Free tickets', 'Cum pot da bilete gratuite fanilor care fac recenzii serioase?'],
    ['🎤', 'Reviews after a show', 'Am concert sâmbătă. Cum strâng recenzii live de la fani?'],
    ['📊', 'Read my stats', 'Explică-mi pe scurt ce văd pe dashboard și cum aleg versiunea câștigătoare'],
  ];
  function empty() {
    const name = me && me.name ? esc(me.name.split(' ')[0]) : '';
    return `<div class="hc-empty">
      <span class="hc-orb huge" aria-hidden="true"></span>
      <h3>Hi${name ? ` ${name}` : ''}! What are we working on?</h3>
      <p>I can set up a track test, a show or free tickets for you, or explain how anything works.</p>
      <div class="hc-sugs">${SUGGEST.map(([i, t, q]) => `<button type="button" class="hc-sug" data-q="${esc(q)}"><span>${i}</span><b>${t}</b></button>`).join('')}</div>
    </div>`;
  }

  const ICON = { create_preview: '🎚️', update_preview: '✏️', create_concert: '🎤', create_reward: '🎟️', update_profile: '👤' };
  function actionLine(a) {
    if (a.type === 'create_preview') return [`New test: “${a.title}”`, [`${a.versions} versions`, a.visibility === 'followers' ? 'followers only' : 'anyone with the link', a.maxListens ? `first ${a.maxListens} listens` : 'no listen limit'].join(' · ')];
    if (a.type === 'update_preview') return ['Change a preview', [a.title && `title “${a.title}”`, a.visibility && (a.visibility === 'followers' ? 'followers only' : 'anyone with the link'), 'maxListens' in a && (a.maxListens ? `${a.maxListens} listens` : 'no limit')].filter(Boolean).join(' · ')];
    if (a.type === 'create_concert') return [`Show: ${a.venue}`, [a.date, a.setlist && a.setlist.length ? `${a.setlist.length} songs` : 'add the setlist before applying'].filter(Boolean).join(' · ')];
    if (a.type === 'create_reward') return [a.title, `${a.cost} points · ${a.stock} available`];
    if (a.type === 'update_profile') return ['New bio', a.bio];
    return [a.type, ''];
  }
  function planCard(pl) {
    const needsSongs = pl.actions.some(a => a.type === 'create_concert' && !(a.setlist && a.setlist.length));
    const done = pl.status === 'applied', gone = pl.status === 'discarded' || pl.status === 'replaced';
    const results = done && pl.results ? `<div class="hc-res">${pl.results.map(r => {
      const l = r.links || {}, ok = !!r.ok;
      const links = [l.upload && `<a href="${esc(l.upload)}">Upload audio</a>`, l.dashboard && `<a href="${esc(l.dashboard)}">Dashboard</a>`, l.fans && `<a href="${esc(l.fans)}">Fan link</a>`, l.code && `<span>Code <b>${esc(l.code)}</b></span>`, l.studio && `<a href="${esc(l.studio)}">Rewards</a>`, l.profile && `<a href="${esc(l.profile)}">Profile</a>`].filter(Boolean).join('');
      return `<div class="hc-r ${ok ? '' : 'bad'}"><b>${ok ? '✓' : '✕'} ${esc(r.title || '')}</b>${ok ? links : `<span>${esc(r.error || 'Failed')}</span>`}</div>`;
    }).join('')}</div>` : '';
    return `<div class="hc-plan ${done ? 'applied' : ''} ${gone ? 'gone' : ''}" data-plan="${esc(pl.id)}">
      <div class="hc-plan-h"><span>✨ Proposed setup</span>${pl.source === 'rules' ? '<em>basic</em>' : ''}</div>
      ${pl.actions.map(a => { const [t, d] = actionLine(a); return `<div class="hc-act"><span class="hc-ai">${ICON[a.type] || '•'}</span><div><b>${esc(t)}</b>${d ? `<small>${esc(d)}</small>` : ''}${a.why ? `<i>${esc(a.why)}</i>` : ''}</div></div>`; }).join('')}
      ${pl.questions && pl.questions.length ? `<div class="hc-q">${pl.questions.map(q => `<div>❓ ${esc(q)}</div>`).join('')}</div>` : ''}
      ${done ? `<div class="hc-applied">✓ Applied</div>${results}` : gone ? `<div class="hc-applied off">${pl.status === 'replaced' ? 'Replaced by a newer plan' : 'Discarded'}</div>` : `
      <div class="hc-plan-b">
        <a class="hc-btn ghost" href="${esc(pl.url)}">Review &amp; edit</a>
        ${pl.actions.length ? `<button type="button" class="hc-btn hc-apply" ${needsSongs ? 'disabled title="Add the setlist on the review page first"' : ''}>Apply</button>` : ''}
      </div>${needsSongs ? '<p class="hc-note">Add the show’s songs on the review page, then apply.</p>' : ''}`}
    </div>`;
  }

  function msgHtml(m, i) {
    if (m.role === 'user') return `<div class="hc-m user"><div class="hc-b">${esc(m.content).replace(/\n/g, '<br>')}</div></div>`;
    return `<div class="hc-m ai" data-i="${i}"><span class="hc-orb sm" aria-hidden="true"></span><div class="hc-body">
      ${m.content ? `<div class="hc-md">${md(m.content)}</div>` : '<div class="hc-dots"><i></i><i></i><i></i></div>'}
      ${m.plan ? planCard(m.plan) : ''}
      ${m.error ? `<div class="hc-err">${esc(m.error)}</div>` : ''}
      ${m.content && !m.streaming ? `<div class="hc-tools"><button type="button" class="hc-copy" aria-label="Copy">⧉ Copy</button>${m.source === 'rules' ? '<span>basic mode</span>' : ''}</div>` : ''}
    </div></div>`;
  }
  function render() {
    log.innerHTML = state.messages.length ? state.messages.map(msgHtml).join('') : empty();
    log.scrollTop = log.scrollHeight;
  }
  function renderLast() {
    const i = state.messages.length - 1, m = state.messages[i];
    const el = log.querySelector(`.hc-m.ai[data-i="${i}"]`);
    if (!el) return render();
    const near = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    el.outerHTML = msgHtml(m, i);
    const last = log.lastElementChild; if (m.streaming && last) last.classList.add('streaming');
    if (near) log.scrollTop = log.scrollHeight;
  }

  function setOpen(open) {
    state.open = open; persist();
    panel.hidden = !open; root.classList.toggle('open', open); fab.setAttribute('aria-expanded', String(open));
    document.documentElement.classList.toggle('hc-lock', open && matchMedia('(max-width: 560px)').matches);
    if (open) { render(); setTimeout(() => input.focus(), 60); }
  }
  function setBusy(b) { busy = b; sendBtn.textContent = b ? '■' : '↑'; sendBtn.setAttribute('aria-label', b ? 'Stop' : 'Send'); sendBtn.classList.toggle('stop', b); }

  async function ask(text) {
    text = text.trim();
    if (!text || busy) return;
    state.messages.push({ role: 'user', content: text });
    const ai = { role: 'assistant', content: '', streaming: true };
    state.messages.push(ai); render(); setBusy(true);
    input.value = ''; autosize();
    ctrl = new AbortController();
    const history = state.messages.slice(0, -1).filter(m => m.content).slice(-12).map(m => ({ role: m.role, content: m.content + (m.plan ? `\n\n(Plan proposed: ${m.plan.summary || m.plan.actions.map(a => actionLine(a)[0]).join('; ')})` : '') }));
    let raf = 0;
    const paint = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderLast(); }); };
    try {
      const r = await fetch('/api/assistant/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: history }), signal: ctrl.signal });
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `Error ${r.status}`); }
      const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n'); buf = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.t === 'delta') { ai.content += ev.text; paint(); }
          else if (ev.t === 'plan') { ai.plan = ev.plan; paint(); }
          else if (ev.t === 'done') { ai.source = ev.source; if (ev.error) ai.note = ev.error; }
          else if (ev.t === 'error') ai.error = ev.error;
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') ai.error = e.message || 'Could not reach HypeMap AI.';
      else if (!ai.content) ai.content = '_Stopped._';
    }
    ai.streaming = false; if (!ai.content && !ai.plan && !ai.error) ai.error = 'No answer. Try again.';
    setBusy(false); persist(); renderLast(); ctrl = null;
  }

  function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px'; }

  // ---------- events ----------
  fab.addEventListener('click', () => setOpen(!state.open));
  $('.hc-close').addEventListener('click', () => { setOpen(false); fab.focus(); });
  $('.hc-new').addEventListener('click', () => { if (ctrl) ctrl.abort(); state.messages = []; persist(); render(); input.focus(); });
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && state.open) { setOpen(false); fab.focus(); } });
  form.addEventListener('submit', e => { e.preventDefault(); if (busy) { if (ctrl) ctrl.abort(); return; } ask(input.value); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  input.addEventListener('input', autosize);
  log.addEventListener('click', async e => {
    const sug = e.target.closest('.hc-sug');
    if (sug) return ask(sug.dataset.q);
    const copy = e.target.closest('.hc-copy');
    if (copy) {
      const m = state.messages[+copy.closest('.hc-m').dataset.i];
      try { await navigator.clipboard.writeText(m.content); copy.textContent = '✓ Copied'; } catch { copy.textContent = 'Copy failed'; }
      return setTimeout(() => { copy.textContent = '⧉ Copy'; }, 1400);
    }
    const apply = e.target.closest('.hc-apply');
    if (apply) {
      const card = apply.closest('.hc-plan'), id = card.dataset.plan;
      apply.disabled = true; apply.textContent = 'Applying…';
      const r = await fetch(`/api/assistant/plans/${encodeURIComponent(id)}/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await r.json().catch(() => ({}));
      const m = state.messages.find(x => x.plan && x.plan.id === id);
      if (r.ok && m) { m.plan = d; persist(); render(); boom(); }
      else if (m && d.status) { m.plan.status = d.status; persist(); render(); }
      else { apply.disabled = false; apply.textContent = 'Apply'; alertIn(card, d.error || 'Could not apply. Try the review page.'); }
    }
  });
  function boom() {
    if (window.HMShare) return HMShare.confetti();
    const s = document.createElement('script'); s.src = '/sharecard.js'; s.onload = () => window.HMShare && HMShare.confetti(); document.head.appendChild(s);
  }
  function alertIn(card, msg) { let p = card.querySelector('.hc-note.err'); if (!p) { p = document.createElement('p'); p.className = 'hc-note err'; card.appendChild(p); } p.textContent = msg; }

  // only for logged-in artists
  fetch('/api/me').then(r => r.json()).then(d => {
    me = d && d.user;
    if (!me || me.role !== 'artist') return;
    document.body.appendChild(root);
    requestAnimationFrame(() => root.classList.add('ready'));
    if (state.open) setOpen(true);
  }).catch(() => {});
  window.HMChat = { open: () => setOpen(true), ask: q => { setOpen(true); ask(q); }, md };
})();
