// HypeMap AI: the "Ask AI" pop-up. Only for artists who are logged in: fans and visitors never see it.
// Answers stream in and are rendered as safe markdown. Suggestions: as buttons when the chat is empty, in the 💡 menu
// at any time, and as follow-up chips after every answer. Artists get plan cards with Review / Apply.
// Ctrl/⌘+K opens it. No libraries.
(() => {
  if (window.HMChat) return;
  const KEY = 'hm-chat-v2', HINT = 'hm-chat-hint';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const RO = /^ro\b/i.test(navigator.language || '') || document.documentElement.lang === 'ro';
  const T = (ro, en) => (RO ? ro : en);
  if (!document.querySelector('link[href="/chat.css"]')) { const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/chat.css'; document.head.appendChild(css); }

  // ---------- suggestions: [icon, label, what gets sent, group] ----------
  const S = {
    artist: [
      ['🎚️', T('Testează o piesă nouă', 'Test a new track'), T('Vreau să testez o piesă nouă cu 3 versiuni, doar pentru urmăritorii mei', 'I want to test a new track with 3 versions, followers only'), 'setup'],
      ['🏆', T('Ce versiune câștigă?', 'Which version wins?'), T('Care versiune câștigă la preview-urile mele și de ce?', 'Which version is winning on my previews, and why?'), 'results'],
      ['🎟️', T('Bilete gratuite', 'Free tickets'), T('Vreau să dau 10 bilete gratuite fanilor care fac recenzii serioase', 'I want to give 10 free tickets to fans who review seriously'), 'setup'],
      ['🎤', T('Recenzii după concert', 'Reviews after a show'), T('Am concert sâmbătă. Cum strâng recenzii live de la fani?', 'I have a show on Saturday. How do I collect live reviews?'), 'setup'],
      ['📉', T('Unde pleacă fanii?', 'Where do fans drop off?'), T('Unde își pierd fanii atenția în piesele mele și ce aș putea tăia?', 'Where do fans lose attention in my tracks, and what should I cut?'), 'results'],
      ['🎬', T('Clipul pentru TikTok', 'My TikTok clip'), T('Care sunt cele mai bune 15 secunde pentru TikTok din piesele mele?', 'What are the best 15 seconds for TikTok in my tracks?'), 'results'],
      ['💬', T('Ce zic fanii?', 'What are fans saying?'), T('Rezumă-mi ce spun fanii în comentarii', 'Summarise what fans say in their comments'), 'results'],
      ['📊', T('Explică-mi statisticile', 'Explain my stats'), T('Explică-mi pe scurt ce văd pe dashboard și cum aleg versiunea pe care o lansez', 'Briefly explain my dashboard and how to choose the version to release'), 'results'],
      ['🔒', T('Doar pentru urmăritori', 'Followers only'), T('Fă ultimul meu preview doar pentru urmăritori, cu o limită de 300 de ascultări', 'Make my latest preview followers only, with a 300-listen limit'), 'setup'],
      ['✍️', T('Scrie-mi bio-ul', 'Write my bio'), T('Scrie-mi un bio scurt și cool pentru profil', 'Write me a short, cool bio for my profile'), 'setup'],
      ['📣', T('Mai mulți ascultători', 'Get more listeners'), T('Cum fac ca mai mulți fani să-mi asculte preview-ul?', 'How do I get more fans to listen to my preview?'), 'grow'],
      ['🔗', T('Linkurile mele', 'My links'), T('Dă-mi linkurile pentru fani și dashboard-urile preview-urilor mele', 'Give me the fan links and dashboards of my previews'), 'grow'],
      ['🗓️', T('Plan de lansare', 'Release plan'), T('Fă-mi un plan pe 2 săptămâni: test cu fanii, alegerea versiunii, lansare', 'Make me a 2-week plan: fan test, pick the version, release'), 'grow'],
    ],
    fan: [
      ['🎧', T('Ce piese noi am?', 'Any new tracks?'), T('Ce piese noi am de ascultat de la artiștii pe care îi urmăresc?', 'What new tracks can I hear from the artists I follow?'), 'listen'],
      ['⭐', T('Câte puncte am?', 'My points'), T('Câte puncte am și cât mai am până la un bilet?', 'How many points do I have and how far am I from a ticket?'), 'points'],
      ['🚀', T('Puncte mai repede', 'Earn points faster'), T('Cum câștig puncte mai repede?', 'How do I earn points faster?'), 'points'],
      ['🎟️', T('Cum folosesc biletul?', 'Using a ticket'), T('Cum folosesc un bilet gratuit la concert?', 'How do I use a free ticket at the show?'), 'points'],
      ['🙈', T('Cum merge testul orb?', 'How the blind test works'), T('Cum funcționează ascultarea pe nevăzute?', 'How does blind listening work?'), 'listen'],
      ['🎤', T('Recenzie la concert', 'Review a show'), T('Am fost la concert, cum las o recenzie?', 'I was at a show, how do I review it?'), 'listen'],
      ['📝', T('O recenzie bună', 'A good review'), T('Ce face o recenzie bună, care contează pentru artist?', 'What makes a review really useful for the artist?'), 'listen'],
    ],
    guest: [
      ['🎤', T('Sunt artist', 'I\'m an artist'), T('Sunt artist. Cum mă ajută HypeMap?', 'I\'m an artist. How does HypeMap help me?'), 'start'],
      ['🎧', T('Sunt fan', 'I\'m a fan'), T('Sunt fan. Ce câștig dacă ascult piese pe HypeMap?', 'I\'m a fan. What do I get from listening on HypeMap?'), 'start'],
      ['🎟️', T('Bilete gratuite', 'Free tickets'), T('Cum primesc bilete gratuite?', 'How do I get free tickets?'), 'start'],
      ['🔒', T('Cine îmi aude piesele?', 'Who hears my tracks?'), T('Cine poate asculta piesele mele nelansate?', 'Who can listen to my unreleased tracks?'), 'start'],
      ['📊', T('Ce statistici primesc?', 'What stats do I get?'), T('Ce statistici primește un artist după test?', 'What stats does an artist get after a test?'), 'start'],
      ['📝', T('Cum îmi fac cont?', 'How do I sign up?'), T('Cum îmi fac cont?', 'How do I sign up?'), 'start'],
    ],
  };
  const GROUPS = { setup: T('Configurează', 'Set up'), results: T('Rezultatele mele', 'My results'), grow: T('Crește', 'Grow'), listen: T('Ascultă', 'Listen'), points: T('Puncte și bilete', 'Points & tickets'), start: T('Despre HypeMap', 'About HypeMap') };
  function pageSuggestions() {
    if (/^\/d\//.test(location.pathname)) return [['🔍', T('Explică rezultatele de aici', 'Explain these results'), T('Explică-mi rezultatele de pe pagina asta: ce versiune câștigă și ce să schimb', 'Explain the results on this page: which version wins and what to change'), 'page'],
      ['✂️', T('Ce să tai din piesă?', 'What should I cut?'), T('Unde pierd atenția fanilor în piesa asta și ce aș putea tăia?', 'Where do I lose fans in this track and what could I cut?'), 'page']];
    if (/^\/cd\//.test(location.pathname)) return [['🔍', T('Cum a fost show-ul?', 'How did the show go?'), T('Rezumă-mi cum a fost concertul ăsta pentru fani', 'Summarise how this show went for the fans'), 'page']];
    return [];
  }

  // ---------- markdown (escaped first, then a small safe subset) ----------
  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
      .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\(hm:(dash|fan|show|listen)\/([\w-]{1,40})\)/g, (_, t, k, id) => `<a href="${k === 'fan' || k === 'listen' ? `/t/${id}` : '#'}" data-hm="${k}/${id}">${t}</a>`)
      .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/(?!\/))[^\s)]*)\)/g, (_, t, u) => `<a href="${u}"${u.startsWith('/') ? '' : ' target="_blank" rel="noopener"'}>${t}</a>`);
  }
  function md(src) {
    const lines = esc(src).replace(/\r/g, '').split('\n'), out = [];
    let list = null, para = [], code = null, table = null;
    const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join('<br>'))}</p>`); para = []; } };
    const flushList = () => { if (list) { out.push(`<${list.t}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.t}>`); list = null; } };
    const flushTable = () => {
      if (!table) return;
      const rows = table.filter(r => !/^\s*\|?\s*:?-{2,}/.test(r)).map(r => r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => inline(c.trim())));
      if (rows.length) out.push(`<div class="hc-tw"><table><thead><tr>${rows[0].map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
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
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }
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
  // Conversations live on the server (per account, any device); this tab keeps a copy to paint at once.
  let state = { conversationId: null, messages: [], open: false };
  try { const s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (s && Array.isArray(s.messages)) state = { conversationId: null, ...s }; } catch { /* private mode */ }
  const persist = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ conversationId: state.conversationId, messages: state.messages.slice(-40), open: state.open, who: state.who })); } catch { /* ignore */ } };
  let busy = false, ctrl = null, me = null, mode = 'guest', links = null;

  // ---------- DOM ----------
  const root = document.createElement('div');
  root.className = 'hc';
  root.innerHTML = `
    <div class="hc-hint" hidden><b>${T('Ai o întrebare?', 'Got a question?')}</b> ${T('Întreabă-mă orice', 'Ask me anything')} ✨<button type="button" class="hc-hint-x" aria-label="${T('Închide', 'Dismiss')}">✕</button></div>
    <button type="button" class="hc-fab" aria-label="Ask HypeMap AI (Ctrl+K)" aria-expanded="false">
      <span class="hc-orb" aria-hidden="true"></span><span class="hc-fab-t">Ask AI</span>
    </button>
    <section class="hc-panel" role="dialog" aria-modal="false" aria-label="HypeMap AI" hidden>
      <header class="hc-head">
        <span class="hc-orb big" aria-hidden="true"></span>
        <div class="hc-title"><b>HypeMap AI</b><small class="hc-sub"></small></div>
        <button type="button" class="hc-icon hc-histb" title="${T('Conversațiile tale', 'Your conversations')}" aria-label="${T('Conversațiile tale', 'Your conversations')}" aria-expanded="false">🕘</button>
        <button type="button" class="hc-icon hc-new" title="${T('Chat nou', 'New chat')}" aria-label="${T('Chat nou', 'New chat')}">✎</button>
        <button type="button" class="hc-icon hc-close" title="${T('Închide', 'Close')} (Esc)" aria-label="${T('Închide', 'Close')}">✕</button>
      </header>
      <div class="hc-log" aria-live="polite"></div>
      <div class="hc-hist" hidden><div class="hc-hist-h"><b>${T('Conversațiile tale', 'Your conversations')}</b><button type="button" class="hc-btn ghost hc-hist-new">✎ ${T('Chat nou', 'New chat')}</button></div><ul class="hc-hist-l"></ul></div>
      <div class="hc-menu" role="menu" hidden></div>
      <form class="hc-form">
        <button type="button" class="hc-ideas" aria-label="${T('Sugestii', 'Suggestions')}" aria-haspopup="menu" aria-expanded="false" title="${T('Sugestii', 'Suggestions')}">💡</button>
        <textarea class="hc-in" rows="1" maxlength="2000" aria-label="Message"></textarea>
        <button type="submit" class="hc-send" aria-label="Send">↑</button>
      </form>
      <p class="hc-foot">${T('AI-ul poate greși. Nu se schimbă nimic până nu apeși Apply.', 'AI can make mistakes. Nothing changes until you press Apply.')}</p>
    </section>`;
  const $ = s => root.querySelector(s);
  const hist = $('.hc-hist'), histBtn = $('.hc-histb');
  const fab = $('.hc-fab'), panel = $('.hc-panel'), log = $('.hc-log'), form = $('.hc-form'), input = $('.hc-in'), sendBtn = $('.hc-send'), menu = $('.hc-menu'), ideas = $('.hc-ideas'), hint = $('.hc-hint');

  const allSugs = () => [...pageSuggestions(), ...S[mode]];
  const sugBtn = ([i, t, q], cls = 'hc-sug') => `<button type="button" class="${cls}" data-q="${esc(q)}"><span aria-hidden="true">${i}</span><b>${esc(t)}</b></button>`;
  function empty() {
    const name = me && me.name ? esc(me.name.split(' ')[0]) : '';
    const title = { artist: T(`Salut${name ? `, ${name}` : ''}! Ce facem azi?`, `Hi${name ? ` ${name}` : ''}! What are we working on?`),
      fan: T(`Salut${name ? `, ${name}` : ''}! Ce asculți azi?`, `Hi${name ? ` ${name}` : ''}! What are we listening to?`),
      guest: T('Salut! Sunt HypeMap AI.', 'Hi! I\'m HypeMap AI.') }[mode];
    const sub = { artist: T('Îți configurez teste, show-uri și bilete, și îți explic rezultatele cu cifrele tale.', 'I set up tests, shows and tickets for you, and explain your results with your own numbers.'),
      fan: T('Găsesc piese noi de la artiștii tăi și te ajut să strângi puncte pentru bilete.', 'I find new tracks from your artists and help you earn points for tickets.'),
      guest: T('Întreabă-mă orice despre HypeMap, pentru artiști sau pentru fani.', 'Ask me anything about HypeMap, for artists or for fans.') }[mode];
    return `<div class="hc-empty">
      <span class="hc-orb huge" aria-hidden="true"></span>
      <h3>${title}</h3><p>${sub}</p>
      <div class="hc-sugs">${allSugs().slice(0, 4).map(s => sugBtn(s)).join('')}</div>
      <button type="button" class="hc-more">💡 ${T('Mai multe idei', 'More ideas')}</button>
    </div>`;
  }
  function renderMenu() {
    const groups = {};
    for (const s of allSugs()) (groups[s[3]] = groups[s[3]] || []).push(s);
    menu.innerHTML = Object.entries(groups).map(([g, list]) => `<div class="hc-mg"><div class="hc-mh">${g === 'page' ? T('Pe pagina asta', 'On this page') : GROUPS[g]}</div>${list.map(s => sugBtn(s, 'hc-mi')).join('')}</div>`).join('');
  }
  function toggleMenu(open = menu.hidden) {
    if (open) renderMenu();
    menu.hidden = !open; ideas.setAttribute('aria-expanded', String(open)); ideas.classList.toggle('on', open);
    if (open) { const first = menu.querySelector('.hc-mi'); if (first) first.focus(); }
  }

  const ICON = { create_preview: '🎚️', update_preview: '✏️', create_concert: '🎤', create_reward: '🎟️', update_profile: '👤' };
  function actionLine(a) {
    if (a.type === 'create_preview') return [a.title ? T(`Test nou: „${a.title}”`, `New test: “${a.title}”`) : T('Test nou: titlul lipsește', 'New test: no title yet'), [T(`${a.versions} versiuni`, `${a.versions} versions`) + (a.labels && a.labels.length ? ` (${a.labels.join(' / ')})` : ''), a.visibility === 'followers' ? T('doar urmăritori', 'followers only') : T('oricine are linkul', 'anyone with the link'), a.maxListens ? T(`primele ${a.maxListens} ascultări`, `first ${a.maxListens} listens`) : T('fără limită', 'no listen limit')].join(' · ')];
    if (a.type === 'update_preview') return [T('Modific un preview', 'Change a preview'), [a.title && `„${a.title}”`, a.visibility && (a.visibility === 'followers' ? T('doar urmăritori', 'followers only') : T('oricine are linkul', 'anyone with the link')), 'maxListens' in a && (a.maxListens ? T(`${a.maxListens} ascultări`, `${a.maxListens} listens`) : T('fără limită', 'no limit'))].filter(Boolean).join(' · ')];
    if (a.type === 'create_concert') return [`Show: ${a.venue}`, [a.date, a.setlist && a.setlist.length ? T(`${a.setlist.length} piese`, `${a.setlist.length} songs`) : T('adaugă piesele înainte de Apply', 'add the setlist before applying')].filter(Boolean).join(' · ')];
    if (a.type === 'create_reward') return [a.title, T(`${a.cost} puncte · ${a.stock} disponibile`, `${a.cost} points · ${a.stock} available`)];
    if (a.type === 'update_profile') return [T('Bio nou', 'New bio'), a.bio];
    return [a.type, ''];
  }
  function planCard(pl) {
    const problems = pl.problems || [];
    const done = pl.status === 'applied', gone = pl.status === 'discarded' || pl.status === 'replaced';
    const results = done && pl.results ? `<div class="hc-res">${pl.results.map(r => {
      const l = r.links || {}, ok = !!r.ok;
      const ls = [l.upload && `<a href="${esc(l.upload)}">${T('Urcă audio', 'Upload audio')}</a>`, l.dashboard && `<a href="${esc(l.dashboard)}">Dashboard</a>`, l.fans && `<a href="${esc(l.fans)}">${T('Link fani', 'Fan link')}</a>`, l.code && `<span>${T('Cod', 'Code')} <b>${esc(l.code)}</b></span>`, l.studio && `<a href="${esc(l.studio)}">${T('Recompense', 'Rewards')}</a>`, l.profile && `<a href="${esc(l.profile)}">${T('Profil', 'Profile')}</a>`].filter(Boolean).join('');
      return `<div class="hc-r ${ok ? '' : 'bad'}"><b>${ok ? '✓' : '✕'} ${esc(r.title || '')}</b>${ok ? ls : `<span>${esc(r.error || 'Failed')}</span>`}</div>`;
    }).join('')}</div>` : '';
    const more = pl.actions.filter(a => a.askedVersions).map(a => `<p class="hc-note">⚠️ ${T(`Ai cerut ${a.askedVersions} versiuni: un test are maxim 3, așa că am păstrat ${a.labels.map(l => `„${esc(l)}”`).join(', ')}. Restul pot intra într-un al doilea test.`, `You asked for ${a.askedVersions} versions: a test has at most 3, so I kept ${a.labels.map(l => `“${esc(l)}”`).join(', ')}. The rest can go in a second test.`)}</p>`).join('');
    const missing = !done && !gone && problems.length ? `<p class="hc-note">${T('Înainte de Apply: ', 'Before you apply: ')}${problems.map(x => esc(x)).join(' ')} ${T('Spune-mi aici sau editează pe pagina de review.', 'Tell me here or edit it on the review page.')}</p>` : '';
    return `<div class="hc-plan ${done ? 'applied' : ''} ${gone ? 'gone' : ''}" data-plan="${esc(pl.id)}">
      <div class="hc-plan-h"><span>✨ ${T('Propunere', 'Proposed setup')}</span>${pl.source === 'rules' ? `<em>${T('simplu', 'basic')}</em>` : ''}</div>
      ${pl.actions.map(a => { const [t, d] = actionLine(a); return `<div class="hc-act"><span class="hc-ai">${ICON[a.type] || '•'}</span><div><b>${esc(t)}</b>${d ? `<small>${esc(d)}</small>` : ''}${a.why ? `<i>${esc(a.why)}</i>` : ''}</div></div>`; }).join('')}
      ${pl.questions && pl.questions.length ? `<div class="hc-q">${pl.questions.map(q => `<div>❓ ${esc(q)}</div>`).join('')}</div>` : ''}${more}
      ${done ? `<div class="hc-applied">✓ ${T('Gata, aplicat', 'Applied')}</div>${results}` : gone ? `<div class="hc-applied off">${pl.status === 'replaced' ? T('Înlocuit de planul de mai jos', 'Replaced by the plan below') : T('Renunțat', 'Discarded')}</div>` : `
      <div class="hc-plan-b">
        <a class="hc-btn ghost" href="${esc(pl.url)}">${T('Vezi și editează', 'Review & edit')}</a>
        ${pl.actions.length ? `<button type="button" class="hc-btn hc-apply" ${problems.length ? 'disabled' : ''}>Apply</button>` : ''}
      </div>${missing}`}
    </div>`;
  }

  function msgHtml(m, i, last) {
    if (m.role === 'user') return `<div class="hc-m user"><div class="hc-b">${esc(m.content).replace(/\n/g, '<br>')}</div></div>`;
    const tools = m.content && !m.streaming ? `<div class="hc-tools"><button type="button" class="hc-copy">⧉ ${T('Copiază', 'Copy')}</button>${last ? `<button type="button" class="hc-retry">↻ ${T('Din nou', 'Retry')}</button>` : ''}${m.source === 'rules' ? `<span>${T('mod simplu', 'basic mode')}</span>` : ''}</div>` : '';
    const next = last && !m.streaming && m.next && m.next.length ? `<div class="hc-next">${m.next.map(q => `<button type="button" class="hc-chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : '';
    return `<div class="hc-m ai${m.streaming ? ' streaming' : ''}" data-i="${i}"><span class="hc-orb sm" aria-hidden="true"></span><div class="hc-body">
      ${m.content ? `<div class="hc-md">${md(m.content)}</div>` : m.error ? '' : `<div class="hc-dots" aria-label="${T('Scrie…', 'Typing…')}"><i></i><i></i><i></i></div>`}
      ${m.plan ? planCard(m.plan) : ''}
      ${m.error ? `<div class="hc-err">${esc(m.error)}${last ? ` <button type="button" class="hc-retry">↻ ${T('Încearcă din nou', 'Try again')}</button>` : ''}</div>` : ''}
      ${tools}${next}
    </div></div>`;
  }
  function render() {
    const n = state.messages.length;
    log.innerHTML = n ? state.messages.map((m, i) => msgHtml(m, i, i === n - 1)).join('') : empty();
    resolveLinks(); log.scrollTop = log.scrollHeight;
  }
  function renderLast() {
    const i = state.messages.length - 1, m = state.messages[i];
    const el = log.querySelector(`.hc-m.ai[data-i="${i}"]`);
    if (!el) return render();
    const near = log.scrollHeight - log.scrollTop - log.clientHeight < 120;
    el.outerHTML = msgHtml(m, i, true);
    resolveLinks();
    if (near) log.scrollTop = log.scrollHeight;
  }
  // [Dashboard](hm:dash/ID) → the artist's real dashboard link (with its key), looked up in their own lists
  async function resolveLinks() {
    const as = [...log.querySelectorAll('a[data-hm]')].filter(a => !a.dataset.ok);
    if (!as.length || mode !== 'artist') return;
    if (!links) {
      links = {};
      try {
        const [pv, cs] = await Promise.all([fetch('/api/me/previews').then(r => r.json()), fetch('/api/me/concerts').then(r => r.json())]);
        (Array.isArray(pv) ? pv : []).forEach(p => { links[`dash/${p.id}`] = p.dashboardUrl; links[`fan/${p.id}`] = p.fanUrl; links[`listen/${p.id}`] = p.fanUrl; });
        (Array.isArray(cs) ? cs : []).forEach(c => { links[`show/${c.id}`] = c.dashboardUrl; });
      } catch { /* links stay as they are */ }
    }
    for (const a of log.querySelectorAll('a[data-hm]')) { const u = links[a.dataset.hm]; if (u) { a.href = u; a.dataset.ok = '1'; } }
  }

  function setOpen(open) {
    state.open = open; persist();
    panel.hidden = !open; root.classList.toggle('open', open); fab.setAttribute('aria-expanded', String(open));
    document.documentElement.classList.toggle('hc-lock', open && matchMedia('(max-width: 560px)').matches);
    if (open) { hideHint(true); render(); setTimeout(() => input.focus(), 60); } else toggleMenu(false);
  }
  function setBusy(b) { busy = b; sendBtn.textContent = b ? '■' : '↑'; sendBtn.setAttribute('aria-label', b ? 'Stop' : 'Send'); sendBtn.classList.toggle('stop', b); }

  async function ask(text, retry = false) {
    text = String(text || '').trim();
    if ((!text && !retry) || busy) return;
    toggleMenu(false); toggleHist(false);
    if (!retry) state.messages.push({ role: 'user', content: text });
    const ai = { role: 'assistant', content: '', streaming: true };
    state.messages.push(ai); render(); setBusy(true);
    input.value = ''; autosize();
    ctrl = new AbortController();
    // the server keeps the conversation: send only the new message (or "answer the last one again")
    const body = retry && state.conversationId ? { conversationId: state.conversationId, retry: true, page: location.pathname }
      : { conversationId: state.conversationId, message: text, page: location.pathname };
    let raf = 0;
    const paint = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderLast(); }); };
    try {
      const r = await fetch('/api/assistant/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
      if (r.status === 404 && state.conversationId) { state.conversationId = null; throw new Error(T('Conversația nu mai există. Scrie din nou ca să începi una nouă.', 'That conversation is gone. Send it again to start a new one.')); }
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
          if (ev.t === 'conversation') { state.conversationId = ev.id; histCache = null; }
          else if (ev.t === 'replaced') { for (const m of state.messages) if (m.plan && ev.ids.includes(m.plan.id)) m.plan.status = 'replaced'; render(); }
          else if (ev.t === 'delta') { ai.content += ev.text; paint(); }
          else if (ev.t === 'plan') { ai.plan = ev.plan; links = null; paint(); }
          else if (ev.t === 'next') ai.next = ev.items;
          else if (ev.t === 'done') ai.source = ev.source;
          else if (ev.t === 'error') ai.error = ev.error;
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') ai.error = e.message || T('Nu am putut ajunge la HypeMap AI.', 'Could not reach HypeMap AI.');
      else if (!ai.content) ai.content = T('_Oprit._', '_Stopped._');
    }
    ai.streaming = false; if (!ai.content && !ai.plan && !ai.error) ai.error = T('Niciun răspuns. Mai încearcă.', 'No answer. Try again.');
    setBusy(false); persist(); renderLast(); ctrl = null;
  }
  function retryLast() {
    if (busy) return;
    while (state.messages.length && state.messages[state.messages.length - 1].role === 'assistant') state.messages.pop();
    const u = state.messages[state.messages.length - 1];
    if (u) ask(u.content, true);
  }

  // ---------- your conversations (stored on the server) ----------
  let histCache = null;
  const ago = t => { const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? T('acum', 'now') : m < 60 ? T(`acum ${m} min`, `${m} min ago`) : m < 1440 ? T(`acum ${Math.round(m / 60)} h`, `${Math.round(m / 60)} h ago`) : new Date(t).toLocaleDateString(); };
  async function loadConversation(id, quiet = false) {
    try {
      const r = await fetch(`/api/assistant/conversations/${encodeURIComponent(id)}`);
      if (!r.ok) { if (state.conversationId === id) { state.conversationId = null; state.messages = []; persist(); render(); } return false; }
      const c = await r.json();
      if (busy) return false;
      state.conversationId = c.id;
      state.messages = c.messages.map(m => ({ role: m.role, content: m.content || (m.stopped ? T('_Oprit._', '_Stopped._') : ''), plan: m.plan || undefined, next: m.next || undefined, source: m.source || undefined }));
      links = null; persist(); if (!quiet || state.open) render();
      return true;
    } catch { return false; }
  }
  async function renderHist() {
    const l = $('.hc-hist-l');
    if (!histCache) { l.innerHTML = `<li class="hc-hist-e">${T('Se încarcă…', 'Loading…')}</li>`; try { histCache = await (await fetch('/api/assistant/conversations')).json(); } catch { histCache = []; } }
    if (!Array.isArray(histCache) || !histCache.length) { l.innerHTML = `<li class="hc-hist-e">${T('Nicio conversație încă. Ce scrii aici rămâne salvat în contul tău.', 'No conversations yet. What you write here is saved to your account.')}</li>`; return; }
    l.innerHTML = histCache.map(c => `<li class="${c.id === state.conversationId ? 'on' : ''}"><button type="button" class="hc-hist-o" data-id="${esc(c.id)}"><b>${esc(c.title)}</b><small>${ago(c.updatedAt)} · ${c.messages} ${T('mesaje', 'messages')}</small></button>
      <button type="button" class="hc-hist-x" data-id="${esc(c.id)}" aria-label="${T('Șterge conversația', 'Delete conversation')}: ${esc(c.title)}" title="${T('Șterge', 'Delete')}">✕</button></li>`).join('');
  }
  function toggleHist(open = hist.hidden) {
    hist.hidden = !open; panel.classList.toggle('hist-open', open); histBtn.setAttribute('aria-expanded', String(open)); histBtn.classList.toggle('on', open);
    if (open) { toggleMenu(false); histCache = null; renderHist(); }
  }
  function newChat() { if (ctrl) ctrl.abort(); state.conversationId = null; state.messages = []; persist(); toggleHist(false); render(); input.focus(); }

  function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px'; }
  function hideHint(forever) { hint.hidden = true; if (forever) try { localStorage.setItem(HINT, '1'); } catch { /* ignore */ } }
  function boom() {
    if (window.HMShare) return HMShare.confetti();
    const s = document.createElement('script'); s.src = '/sharecard.js'; s.onload = () => window.HMShare && HMShare.confetti(); document.head.appendChild(s);
  }

  // ---------- events ----------
  fab.addEventListener('click', () => setOpen(!state.open));
  hint.addEventListener('click', e => { if (e.target.closest('.hc-hint-x')) return hideHint(true); setOpen(true); });
  $('.hc-close').addEventListener('click', () => { setOpen(false); fab.focus(); });
  $('.hc-new').addEventListener('click', newChat);
  histBtn.addEventListener('click', () => toggleHist());
  hist.addEventListener('click', async e => {
    if (e.target.closest('.hc-hist-new')) return newChat();
    const x = e.target.closest('.hc-hist-x');
    if (x) {
      if (x.dataset.confirm !== '1') { x.dataset.confirm = '1'; x.textContent = T('Șterg?', 'Delete?'); x.classList.add('sure'); return; }
      const r = await fetch(`/api/assistant/conversations/${encodeURIComponent(x.dataset.id)}`, { method: 'DELETE' });
      if (r.ok && x.dataset.id === state.conversationId) { state.conversationId = null; state.messages = []; persist(); render(); }
      histCache = null; return renderHist();
    }
    const o = e.target.closest('.hc-hist-o');
    if (o && !busy) { if (await loadConversation(o.dataset.id)) toggleHist(false); }
  });
  ideas.addEventListener('click', () => toggleMenu());
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && root.isConnected) { e.preventDefault(); setOpen(!state.open); }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !root.isConnected) return;
    if (!hist.hidden) { toggleHist(false); histBtn.focus(); } else if (!menu.hidden) { toggleMenu(false); ideas.focus(); } else if (state.open) { setOpen(false); fab.focus(); }
  });
  menu.addEventListener('keydown', e => {
    const items = [...menu.querySelectorAll('.hc-mi')], i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]; if (n) n.focus(); }
  });
  document.addEventListener('click', e => { if (!menu.hidden && !e.target.closest('.hc-menu, .hc-ideas, .hc-more')) toggleMenu(false); });
  form.addEventListener('submit', e => { e.preventDefault(); if (busy) { if (ctrl) ctrl.abort(); return; } ask(input.value); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
    if (e.key === '/' && !input.value) { e.preventDefault(); toggleMenu(true); }
  });
  input.addEventListener('input', autosize);
  menu.addEventListener('click', e => { const b = e.target.closest('[data-q]'); if (b) ask(b.dataset.q); });
  log.addEventListener('click', async e => {
    const q = e.target.closest('.hc-sug, .hc-chip');
    if (q) return ask(q.dataset.q);
    if (e.target.closest('.hc-more')) { e.stopPropagation(); return toggleMenu(true); }
    if (e.target.closest('.hc-retry')) return retryLast();
    const copy = e.target.closest('.hc-copy');
    if (copy) {
      const m = state.messages[+copy.closest('.hc-m').dataset.i];
      try { await navigator.clipboard.writeText(m.content); copy.textContent = `✓ ${T('Copiat', 'Copied')}`; } catch { copy.textContent = T('Nu s-a copiat', 'Copy failed'); }
      return setTimeout(() => { copy.textContent = `⧉ ${T('Copiază', 'Copy')}`; }, 1400);
    }
    const hm = e.target.closest('a[data-hm]:not([data-ok])');
    if (hm && hm.getAttribute('href') === '#') { e.preventDefault(); await resolveLinks(); if (hm.dataset.ok) location.href = hm.href; return; }
    const apply = e.target.closest('.hc-apply');
    if (apply) {
      const card = apply.closest('.hc-plan'), id = card.dataset.plan;
      apply.disabled = true; apply.textContent = T('Se aplică…', 'Applying…');
      const r = await fetch(`/api/assistant/plans/${encodeURIComponent(id)}/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await r.json().catch(() => ({}));
      const m = state.messages.find(x => x.plan && x.plan.id === id);
      if (r.ok && m) { m.plan = d; links = null; histCache = null; persist(); render(); boom(); }
      else if (m && d.status) { m.plan.status = d.status; persist(); render(); }
      else { apply.disabled = false; apply.textContent = 'Apply'; let p = card.querySelector('.hc-note.err'); if (!p) { p = document.createElement('p'); p.className = 'hc-note err'; card.appendChild(p); } p.textContent = d.error || T('Nu s-a putut aplica. Încearcă pagina de review.', 'Could not apply. Try the review page.'); }
    }
  });

  let started = false;
  function start(user) {
    if (started || !user || user.role !== 'artist') return; // only logged-in artists get the assistant
    started = true;
    me = user; mode = 'artist';
    const who = me ? me.id : 'guest';
    if (state.who && state.who !== who) { state.messages = []; state.conversationId = null; } // a different account: start fresh
    state.who = who; persist();
    // pick up where they left off: this tab's conversation, else their latest one (any device)
    if (state.conversationId) loadConversation(state.conversationId, true);
    else if (!state.messages.length) fetch('/api/assistant/conversations').then(r => (r.ok ? r.json() : [])).then(l => { if (Array.isArray(l) && l[0] && !state.messages.length && !busy) loadConversation(l[0].id, true); }).catch(() => {});
    $('.hc-sub').textContent = { artist: T('Managerul și analistul tău', 'Your manager & data analyst'), fan: T('Ghidul tău muzical', 'Your music guide'), guest: T('Întreabă orice despre HypeMap', 'Ask anything about HypeMap') }[mode];
    input.placeholder = { artist: T('Întreabă sau cere ceva…', 'Ask or set something up…'), fan: T('Întreabă orice…', 'Ask anything…'), guest: T('Întreabă orice…', 'Ask anything…') }[mode];
    document.body.appendChild(root);
    requestAnimationFrame(() => root.classList.add('ready'));
    // on a phone the pop-up covers the whole page: after a link from the chat (Dashboard, Upload audio…) the new
    // page shows first, and the conversation is one tap away on the button
    if (state.open) { if (matchMedia('(max-width: 560px)').matches) { state.open = false; persist(); } else setOpen(true); }
    else {
      let seen = false; try { seen = !!localStorage.getItem(HINT); } catch { /* ignore */ }
      if (!seen) { setTimeout(() => { if (!state.open) hint.hidden = false; }, 1800); setTimeout(() => hideHint(false), 11000); }
    }
  }
  fetch('/api/me').then(r => (r.ok ? r.json() : {})).then(d => start(d && d.user)).catch(() => {});
  document.addEventListener('hm:me', e => start(e.detail)); // the studio logs in without a reload
  window.HMChat = { open: () => setOpen(true), ask: q => { setOpen(true); ask(q); }, md };
})();
