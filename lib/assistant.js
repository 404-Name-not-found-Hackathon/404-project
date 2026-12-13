// AI setup assistant for artists: one prompt in, a proposed configuration out. Nothing is changed here:
// the artist reviews the plan and applies it (server.js). Model: DeepSeek (DEEPSEEK_API_KEY). Without a key,
// or if the call fails, a rule-based parser makes a simpler plan, so the demo never breaks.
// Every action the model proposes is validated and clamped here: the model can only suggest, never act.

const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-flash';
const BASE_URL = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
const MAX_ACTIONS = 8;
const MAX_VERSIONS = 3; // one preview tests 2 or 3 versions (the player, the charts and the stats are built for that)
const TYPES = ['create_preview', 'update_preview', 'create_concert', 'create_reward', 'update_profile'];

const str = (x, max) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const int = x => (Number.isFinite(Number(x)) ? Math.round(Number(x)) : NaN);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// What the model knows about the artist: only their own name, bio, previews and shows.
function contextText(ctx) {
  const lines = [`Artist: ${ctx.name}. Followers: ${ctx.followers}. Bio: ${ctx.bio || '(empty)'}`];
  lines.push(ctx.previews.length ? 'Existing previews:' : 'No previews yet.');
  for (const p of ctx.previews) lines.push(`- id ${p.id}: "${p.title}", ${p.versions} versions, visibility ${p.visibility}, listen limit ${p.maxListens ?? 'none'} (${p.listens} used)${p.expired ? ', expired' : ''}`);
  lines.push(ctx.concerts.length ? 'Existing shows:' : 'No shows yet.');
  for (const c of ctx.concerts) lines.push(`- id ${c.id}: ${c.venue}${c.date ? `, ${c.date}` : ''}, ${c.setlist.length} songs`);
  return lines.join('\n');
}

const SYSTEM = `You set up HypeMap for a music artist. HypeMap lets artists test unreleased versions of a track with fans (blind listening test), collect reviews after concerts, and offer free tickets that fans earn with points for serious reviews.
Turn the artist's request into a configuration plan. Reply with JSON only, in this shape:
{"summary": "one or two sentences, in the artist's language",
 "actions": [ one object per change, at most ${MAX_ACTIONS} ],
 "questions": ["anything important the artist did not say, max 3, optional"]}
Action objects (use exactly these fields):
- {"type":"create_preview","ref":"p1","title":"track title","versions":2|3,"labels":["private name of each version, exactly one per version"],"question":"what fans are asked at the end","visibility":"link"|"followers","maxListens":number|null,"criteria"?:["hook","vocals","production","vibe"],"why":"..."}
- {"type":"update_preview","previewId":"an existing preview id","title"?:"...","visibility"?:"link"|"followers","maxListens"?:number|null,"criteria"?:[...],"why":"..."}
- {"type":"create_concert","ref":"c1","venue":"...","date":"...","setlist":["song", "..."],"why":"..."}
- {"type":"create_reward","title":"...","description":"...","cost":20-1000,"stock":1-500,"concertRef":"c1" or an existing show id or null,"why":"..."}
- {"type":"update_profile","bio":"max 280 characters","why":"..."}
Rules:
- Only do what the artist asked for or what is clearly needed for it. Never invent songs, venues, dates or numbers: leave a field empty and add a question instead.
- "followers only", "doar urmăritorii" -> visibility "followers". A listen limit like "first 300 fans" -> maxListens 300.
- What fans rate (criteria): default ["hook","vibe"]. "instrumental", "fără voce", "beat" -> leave out "vocals". "no ratings", "fără note" -> []. Only set criteria when the artist talks about it.
- Free tickets are rewards. Default cost 100 points. Link a ticket to its show with concertRef.
- Labels are the artist's private names for the versions (fans never see them): use what the artist says, e.g. "Original", "Radio edit". One label per version: "labels" has exactly "versions" entries.
- One preview tests 2 or 3 versions. If the artist wants more, put the 3 they care most about in one preview and say in "why" that the rest can go in a second test.
- If the track title is not known, leave "title" empty and ask for it in "questions".
- "why" is one short sentence explaining the setting to the artist, in their language.
- Be a helpful manager: when the artist leaves out a setting that matters, propose a sensible default and say so in "why" (e.g. a listen limit around 2-3x their followers so it feels exclusive, or followers-only for a first test). Mark it clearly as your suggestion.
- When the artist asks to change an earlier plan, return the WHOLE updated plan (all actions, not only the changed ones).
- Write "summary", "why" and "questions" in the language the artist writes in (Romanian or English).`;

// history: { prompt, plan } of the plan being changed, so the model can edit it instead of starting over
async function callDeepSeek(prompt, ctx, fetchImpl = fetch, history = null) {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return null;
  const messages = [{ role: 'system', content: SYSTEM }];
  if (history) {
    messages.push({ role: 'user', content: `${contextText(ctx)}\n\nThe artist's request:\n${history.prompt}\n\nReply with the JSON plan.` });
    messages.push({ role: 'assistant', content: JSON.stringify({ summary: history.summary || '', actions: history.actions || [] }) });
    messages.push({ role: 'user', content: `Change the plan: ${prompt}\n\nReply with the whole updated JSON plan.` });
  } else {
    messages.push({ role: 'user', content: `${contextText(ctx)}\n\nThe artist's request:\n${prompt}\n\nReply with the JSON plan.` });
  }
  const r = await fetchImpl(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: MODEL, temperature: 0.2, max_tokens: 1500, response_format: { type: 'json_object' }, messages,
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!r.ok) throw new Error(`DeepSeek ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const data = await r.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text || !text.trim()) throw new Error('DeepSeek returned an empty answer');
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}

// ---------- validation: everything the model says goes through here ----------
// rating criteria the model may set: known keys only, in a fixed order ("instrumental" -> no vocals)
const CRIT_KEYS = ['hook', 'vocals', 'production', 'vibe'];
const criteriaOf = a => (Array.isArray(a.criteria) ? CRIT_KEYS.filter(k => a.criteria.includes(k)) : null);
function normalizeAction(a, ctx, refs, warnings) {
  if (!a || !TYPES.includes(a.type)) return null;
  const why = str(a.why, 200);
  if (a.type === 'create_preview') {
    const title = str(a.title, 120);
    // the number of versions is what the artist asked for or the number of names given, whichever is bigger
    const named = (Array.isArray(a.labels) ? a.labels : typeof a.labels === 'string' ? a.labels.split(/[,\n]/) : []).map(l => str(l, 60)).filter(Boolean);
    const want = Math.max(int(a.versions) || 0, named.length) || 2;
    const versions = clamp(want, 2, MAX_VERSIONS);
    if (want > MAX_VERSIONS) warnings.push(`A preview tests up to ${MAX_VERSIONS} versions at once: kept ${named.length > MAX_VERSIONS ? named.slice(0, MAX_VERSIONS).map(l => `"${l}"`).join(', ') : `the first ${MAX_VERSIONS}`}. Make a second preview for the rest.`);
    // private names, one per version, never two the same (the dashboard tells them apart by name)
    const seen = new Set();
    const labels = Array.from({ length: versions }, (_, i) => {
      let l = named[i] || `Version ${'ABC'[i]}`;
      if (seen.has(l.toLowerCase())) l = `${l} (${i + 1})`.slice(0, 60);
      seen.add(l.toLowerCase()); return l;
    });
    let maxListens = a.maxListens == null || a.maxListens === '' ? null : int(a.maxListens);
    if (maxListens != null && !(maxListens >= 1)) maxListens = null;
    if (maxListens != null) maxListens = clamp(maxListens, 1, 10000);
    const ref = /^p\d{1,2}$/.test(a.ref) && !refs.p.has(a.ref) ? a.ref : `p${refs.p.size + 1}`; refs.p.add(ref);
    return { type: a.type, ref, title, versions, labels, question: str(a.question, 200) || 'Which version would you add to your playlist?',
      visibility: a.visibility === 'followers' ? 'followers' : 'link', maxListens, ...(criteriaOf(a) ? { criteria: criteriaOf(a) } : {}),
      ...(want > MAX_VERSIONS ? { askedVersions: want } : {}), ...(title ? {} : { missing: ['title'] }), why };
  }
  if (a.type === 'update_preview') {
    const p = ctx.previews.find(x => x.id === a.previewId);
    if (!p) { warnings.push('Skipped a change to a preview that is not yours.'); return null; }
    const out = { type: a.type, previewId: p.id, previewTitle: p.title, why };
    if (a.title != null && str(a.title, 120)) out.title = str(a.title, 120);
    if (a.visibility === 'link' || a.visibility === 'followers') out.visibility = a.visibility;
    if ('maxListens' in a) { const n = a.maxListens == null ? null : int(a.maxListens); out.maxListens = n == null || !(n >= 1) ? null : clamp(n, 1, 10000); }
    if (criteriaOf(a)) out.criteria = criteriaOf(a);
    return Object.keys(out).length > 4 ? out : null;
  }
  if (a.type === 'create_concert') {
    const ref = /^c\d{1,2}$/.test(a.ref) && !refs.c.has(a.ref) ? a.ref : `c${refs.c.size + 1}`; refs.c.add(ref);
    const setlist = (Array.isArray(a.setlist) ? a.setlist : String(a.setlist || '').split('\n')).map(x => str(x, 100)).filter(Boolean).slice(0, 40);
    return { type: a.type, ref, venue: str(a.venue, 120), date: str(a.date, 40), setlist, why };
  }
  if (a.type === 'create_reward') {
    let cost = int(a.cost); if (!(cost >= 1)) cost = 100;
    let stock = int(a.stock); if (!(stock >= 1)) stock = 10;
    let concertRef = null;
    if (typeof a.concertRef === 'string' && (refs.c.has(a.concertRef) || ctx.concerts.some(c => c.id === a.concertRef))) concertRef = a.concertRef;
    return { type: a.type, title: str(a.title, 100) || 'Free ticket', description: str(a.description, 280),
      cost: clamp(cost, 20, 1000), stock: clamp(stock, 1, 500), concertRef, why };
  }
  if (a.type === 'update_profile') {
    const bio = str(a.bio, 280);
    return bio ? { type: a.type, bio, why } : null;
  }
  return null;
}

function normalizePlan(raw, ctx) {
  const warnings = [], refs = { p: new Set(), c: new Set() };
  const list = Array.isArray(raw && raw.actions) ? raw.actions.slice(0, MAX_ACTIONS) : [];
  // shows first, so a ticket can point at a show created in the same plan
  const ordered = [...list.filter(a => a && a.type === 'create_concert'), ...list.filter(a => !a || a.type !== 'create_concert')];
  const actions = ordered.map(a => normalizeAction(a, ctx, refs, warnings)).filter(Boolean);
  const questions = (Array.isArray(raw && raw.questions) ? raw.questions : []).map(q => str(q, 200)).filter(Boolean).slice(0, 3);
  return { summary: str(raw && raw.summary, 400), actions, warnings: [...new Set(warnings)], questions };
}

// What must be filled in before a plan can be applied (nothing is created while any of this is missing)
function planProblems(actions) {
  const out = [];
  for (const a of actions) {
    if (a.type === 'create_preview' && !a.title) out.push('Add the track title for the new preview.');
    if (a.type === 'create_concert' && !a.venue) out.push('Add the venue of the show.');
    if (a.type === 'create_concert' && !(a.setlist && a.setlist.length)) out.push(`Add the songs of the show${a.venue ? ` at ${a.venue}` : ''}.`);
  }
  return out;
}

// ---------- fallback without AI: understands the common requests (EN + RO) ----------
function rulesPlan(prompt, ctx) {
  const t = ` ${String(prompt)} `, low = t.toLowerCase(), actions = [];
  const num = re => { const m = low.match(re); return m ? parseInt(m[1], 10) : null; };
  const quoted = (t.match(/["“„']([^"”']{2,80})["”']/) || [])[1];
  const WORDS = { two: 2, doua: 2, două: 2, three: 3, trei: 3, four: 4, patru: 4, five: 5, cinci: 5, six: 6, sase: 6, șase: 6 };
  const vm = low.match(/\b(\d{1,2}|two|three|four|five|six|dou[aă]|trei|patru|cinci|[sș]ase)\s+(?:different\s+|diferite\s+)?(?:versions?|versiuni|variante|mix(?:uri|e|es)?)(?![\wăâîșț])/);
  // a change ("add a third version") comes first in the text and wins over the count in the original request
  const versions = (/third version|a treia (?:versiune|variant)/.test(low) ? 3 : null) || (vm ? (WORDS[vm[1]] || parseInt(vm[1], 10)) : null);
  const notFollowers = /(?:anyone|everyone|oricine|toat[aă] lumea|public)\b/.test(low) && !/only|doar/.test(low.split(/anyone|everyone|oricine|public/)[0].slice(-20));
  const followers = !notFollowers && /followers?\s*only|only\s*(?:for\s*)?(?:my\s*)?followers|doar\s*(?:pentru\s*)?(?:urm[aă]ritori|fanii mei)|urm[aă]ritorii/.test(low);
  const noLimit = /no\s+(?:listen\s+)?limit|unlimited|(?:remove|drop|delete)\s+(?:the\s+)?(?:listen\s+)?limit|f[aă]r[aă]\s+limit[aă]|nelimitat|(?:scoate|elimin[aă]|[sș]terge)\s+limit/.test(low);
  const noTickets = /(?:drop|remove|no|without|delete)\s+(?:the\s+)?(?:free\s+)?tickets?|f[aă]r[aă]\s+bilete|scoate\s+biletele|f[aă]r[aă]\s+recompens/.test(low);
  const listens = num(/(\d{1,5})\s*(?:de\s+)?(?:listens?|ascult[aă]ri|plays|fans|fani|people|oameni)(?![\wăâîșț])/);
  const tickets = num(/(\d{1,3})\s*(?:free\s*|de\s+)?(?:tickets?|bilete)/);
  const points = num(/(\d{2,4})\s*(?:points?|puncte|pct)\b/);
  const venueRaw = (t.match(/\b(?:at|la|@)\s+([A-ZĂÂÎȘȚ][\wăâîșțĂÂÎȘȚ.&' -]{1,40}?)(?=\s+(?:on|pe|in|în|,|\.|$)|[,.]|\s*$)/) || [])[1];
  // "la Old One" names one of their previews, not a venue
  const venue = venueRaw && !(ctx.previews || []).some(x => x.title && x.title.toLowerCase() === venueRaw.trim().toLowerCase()) ? venueRaw : undefined;
  const date = (t.match(/\b(?:on|pe)\s+(\d{1,2}\s+[A-Za-zăâîșț]{3,12}|[A-Z][a-z]{2,8}\s+\d{1,2})/) || [])[1];
  const limitTo = num(/limit[aăe]?\w*[^0-9]{0,40}?(\d{1,5})/);
  // "change my bio to: ...", "schimbă bio-ul meu în: ..." -> the new bio (and nothing else is read from that text)
  const bioAt = low.search(/\bbio(?:-?ul)?\b/);
  const bioText = bioAt < 0 ? '' : (t.slice(bioAt).match(/^\S+(?:\s+meu)?\s*(?::|\s(?:to|in|în|la)\s*:?)\s*(.{3,})$/i) || [])[1] || '';
  if (bioText) {
    const plan = normalizePlan({ actions: [{ type: 'update_profile', bio: bioText.trim().replace(/^["“„']|["”']$/g, ''), why: 'Your new bio, shown on your artist page.' }] }, ctx);
    plan.summary = 'Basic plan made without AI: check the details before applying.';
    return plan;
  }
  // an existing preview named in the request ("make "Old One" followers only", "set the limit of Old One to 500")
  // is changed, not created a second time, unless they clearly ask for a new one
  const existing = (ctx.previews || []).filter(x => x.title && x.title.length >= 3)
    .find(x => new RegExp(`(?:^|[^\\wăâîșț])${x.title.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\wăâîșț])`).test(low));
  // a quoted title that is not that preview's ("Neon Rain 2" next to "Neon Rain") is a new track
  // (a number of versions means a new test: versions can't be changed on a preview that already exists)
  if (existing && !vm && !/third version|a treia/.test(low) && !/\b(new|nou[aă]?|alt[aă]?|another)\b/.test(low) && (!quoted || quoted.toLowerCase() === existing.title.toLowerCase())) {
    const ch = { type: 'update_preview', previewId: existing.id, why: 'A change to a preview you already have.' };
    if (followers) ch.visibility = 'followers'; else if (notFollowers) ch.visibility = 'link';
    if (noLimit) ch.maxListens = null; else if (limitTo || listens) ch.maxListens = limitTo || listens;
    if (Object.keys(ch).length > 3) actions.push(ch);
  }
  // untitled but named after the word: "my new single Neon Rain with two mixes", "noua mea piesă Neon cu 2 versiuni"
  const named = (t.match(/\b(?:single|track|song|pies[aă]|melodi[ae])\s+(?:(?:nou[aă]|new|mea|my)\s+)*([A-ZĂÂÎȘȚ0-9][\wăâîșțĂÂÎȘȚ'’-]*(?:\s+[A-ZĂÂÎȘȚ0-9][\wăâîșțĂÂÎȘȚ'’-]*){0,4})/) || [])[1];
  // the private names of the versions: "2 versions: Original and Radio edit", "variante: Original și Acustic"
  const SETTING = /follower|urm[aă]rit|listen|ascult|ticket|bilet|limit|only|doar|point|punct|\d/i;
  const labelText = (t.match(/(?:versions?|versiuni(?:le)?|variante(?:le)?|mix(?:uri|es)?)\s*(?::|-|—)\s*([^.;\n]+)/i) || [])[1] || '';
  const labels = labelText.split(/,|\s+(?:and|și|si|&)\s+/i).map(x => x.trim().replace(/^["“„']|["”']$/g, '')).filter(x => x && x.length <= 40 && !SETTING.test(x)).slice(0, 6);
  const wantsPreview = !actions.length && (versions || quoted || named || /\b(preview|test|single|pies[aă]|track|mix)/.test(low));
  if (wantsPreview) actions.push({ type: 'create_preview', ref: 'p1', title: quoted || named || '', versions: versions || Math.max(2, labels.length), // no made-up title: we ask
    labels, visibility: followers ? 'followers' : 'link', maxListens: noLimit ? null : listens,
    why: followers ? 'Only your followers can open it.' : 'Anyone with the link can listen.' });
  // the songs, only when they are written out: "with songs Intro, Neon, Encore", "cu piesele: Intro, Neon și Encore"
  const songText = venue ? ((t.match(/\b(?:songs?|piese(?:le)?|setlist(?:-ul)?)\s*(?::|-)?\s*([^.;\n]+)/i) || [])[1] || '') : '';
  const setlist = songText.split(/,|\s+(?:and|și|si|&)\s+/i).map(x => x.trim().replace(/^["“„']|["”']$/g, '')).filter(x => x && x.length <= 100 && !/^\d+$/.test(x)).slice(0, 40);
  // "my show at Control Club" (no new date or songs) is a show they already have: tickets go to it, no second show
  const knownShow = venue && !setlist.length && !date && !/\b(new|nou|alt|another)\b/.test(low)
    ? (ctx.concerts || []).find(c => c.venue && c.venue.toLowerCase() === venue.trim().toLowerCase()) : null;
  if (venue && !knownShow) actions.push({ type: 'create_concert', ref: 'c1', venue: venue.trim(), date: date || '', setlist, // never guess the songs: without them the artist adds them before Apply
    why: 'Fans at the show review it with a code shown on the screen.' });
  if (!noTickets && (tickets || /\b(tickets?|bilete?)\b/.test(low))) actions.push({ type: 'create_reward', title: `Free ticket${venue ? `: ${ctx.name} @ ${venue.trim()}` : ''}`,
    description: 'For fans who review seriously.', cost: points || 100, stock: tickets || 10, concertRef: knownShow ? knownShow.id : venue ? 'c1' : null,
    why: 'Fans earn points for serious reviews and claim the ticket with them.' });
  const plan = normalizePlan({ actions }, ctx);
  plan.summary = actions.length ? 'Basic plan made without AI: check the details before applying.' : '';
  if (!actions.length) plan.questions = ['Tell me what to set up: a track to test (how many versions, who can listen, how many listens), a show, or free tickets.'];
  if (plan.actions.some(a => a.type === 'create_preview' && !a.title)) plan.questions.push('What is the track called? Write it in quotes, e.g. "Midnight Signal".');
  return plan;
}

async function makePlan(prompt, ctx, fetchImpl, history = null) {
  // without AI, a change is read first and the original request fills in the rest
  const rulesText = history ? `${prompt} ${history.prompt}` : prompt;
  try {
    const raw = await callDeepSeek(prompt, ctx, fetchImpl, history);
    if (raw) {
      const plan = normalizePlan(raw, ctx);
      if (plan.actions.length || plan.questions.length) return { source: 'deepseek', model: MODEL, ...plan };
    }
  } catch (e) {
    console.error('assistant: DeepSeek failed, using rules:', e.message);
    return { source: 'rules', error: 'The AI did not answer, so this is a simpler plan.', ...rulesPlan(rulesText, ctx) };
  }
  return { source: 'rules', ...rulesPlan(rulesText, ctx) };
}

module.exports = { makePlan, normalizePlan, planProblems, rulesPlan, contextText, SYSTEM, MODEL, MAX_VERSIONS };
