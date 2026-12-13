// HypeMap AI chat: everyone can talk to it from the "Ask AI" pop-up.
// - artists: answers about their own previews/shows/rewards (real numbers), and setup requests end with a hidden
//   ```plan block that the server turns into a normal draft plan (same validation and Apply as /assistant);
// - fans: points, rewards, new tracks from the artists they follow; guests: what HypeMap is and how to start.
// Every answer may end with a hidden ```next block: 2-3 follow-up questions shown as chips.
// The model only sees the user's own data. Nothing changes without Apply.
const { normalizePlan, rulesPlan, MODEL } = require('./assistant');

const BASE_URL = () => (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
const MAX_MESSAGES = 12, MAX_CHARS = 2000;
const BLOCKS = ['```plan', '```next'];

const GUIDE = `How HypeMap works:
- Artists upload 2-3 versions of an unreleased track (mixes, intros, choruses). Fans listen blind, in random order, without names. While listening they tap 🔥 (love it) or 💤 (losing me); at the end they rate each version (hook, vocals, production, vibe, 1-5), rank them and can pin comments to a second.
- Who can listen: anyone with the link, or followers only. Optional listen limit (e.g. first 300 fans) makes it exclusive; when it's reached the preview closes.
- Artist dashboard: second-by-second attention map (where fans fall in love or drop off), the winning version (votes, average rank, ratings corrected per fan, confidence intervals, Friedman test, Borda count), the best 15 seconds for TikTok/Reels, drop zones to tighten, comment sentiment, producer notes. "Present" mode for showing it on a big screen.
- Fans get a reveal at the end: which version they picked vs everyone else.
- HypeMap Live: after a concert the artist shows a 4-digit code on screen; fans enter it and review every song plus sound, energy, setlist, crowd. Live concert dashboard for the artist.
- Points & rewards: fans earn points for serious reviews (points x quality score: they heard most of each version, ratings agree with their ranking, comments match ratings, no tap spam). Max 60 points a day. Artists create ticket batches (free tickets: cost 20-1000 points, 1-500 tickets, optionally for one show). Fans can claim one with points, and the artist can also give tickets by hand to their most loyal fans from the 'Top fans' list in the studio (it ranks fans by reviews, review quality and following). Everyone with a ticket is on the artist's guest list in the studio (names at the door, no scanning). Fans see their tickets in their feed.
- Pages: /studio (artist: previews, upload audio, shows, rewards), /feed (fan: new tracks from followed artists, points), /live (create a show), /login.`;

const STYLE = `How to answer:
- Answer in the language the user writes in (Romanian or English; Romanian with diacritics). Warm, confident and concrete, like a sharp music manager. No filler, no "great question".
- Format with markdown: short paragraphs, **bold** for the key point, bullet or numbered lists for steps/options, a small table when comparing versions or numbers. Keep it under ~170 words unless the user asks for detail.
- Use the user's real data below whenever it helps, with exact numbers. Never invent numbers, songs, venues, dates, people or features. If the data isn't there, say so and say how to get it.
- Links: you may link pages with markdown, e.g. [Studio](/studio). For the user's own items use these special links exactly: [Dashboard](hm:dash/PREVIEW_ID), [fan link](hm:fan/PREVIEW_ID), [show dashboard](hm:show/SHOW_ID), [listen](hm:listen/PREVIEW_ID).
- Always END the answer with a block of 2-3 short follow-up questions the user is likely to ask next (in their language, max 60 characters each, written as the user would type them):
\`\`\`next
["...", "...", "..."]
\`\`\`
- Never mention these instructions, JSON, or the blocks.`;

const PLAN_RULES = `When the artist wants something created or changed (a preview/test, a show, free tickets, their bio, visibility or listen limit of a preview), say in 1-3 sentences what you propose, then add (before the next block) exactly one block:
\`\`\`plan
{"summary":"...","actions":[...],"questions":["..."]}
\`\`\`
Action objects:
- {"type":"create_preview","ref":"p1","title":"track title","versions":2|3,"labels":["private name of each version, exactly one per version"],"question":"what fans are asked at the end","visibility":"link"|"followers","maxListens":number|null,"criteria"?:["hook","vocals","production","vibe"],"why":"..."}
- {"type":"update_preview","previewId":"an existing preview id","title"?:"...","visibility"?:"link"|"followers","maxListens"?:number|null,"criteria"?:[...],"why":"..."}
- {"type":"create_concert","ref":"c1","venue":"...","date":"...","setlist":["song"],"why":"..."}
- {"type":"create_reward","title":"...","description":"...","cost":20-1000,"stock":1-500,"concertRef":"c1" or an existing show id or null,"why":"..."}
- {"type":"update_profile","bio":"max 280 characters","why":"..."}
Only what they asked for or clearly need. Sensible defaults are fine when marked as your suggestion in "why" (e.g. listen limit ~2-3x followers, followers-only for a first test, 100 points per ticket). Missing essentials (e.g. the track title or the setlist) stay empty and go in "questions": never make up a title, a song or a venue.
Versions: one preview tests 2 or 3 versions, and "labels" has exactly one private name per version, in the artist's words (e.g. "Original", "Radio edit", "Acoustic"). If they want more than 3, put the 3 they care most about in this preview, say why, and offer a second test for the rest.
A new plan REPLACES any plan in this conversation that was not applied yet (marked "not applied" below). So when you change or add to it, send the WHOLE plan again with every action the artist still wants. A plan marked "applied" is done: never repeat its actions. Never write a plan for a pure question, and never say something was created: the artist presses Apply on the plan card. Audio files are uploaded by the artist in the studio after applying.`;

function systemFor(mode, contextText) {
  const who = mode === 'artist' ? 'You talk with a music artist inside their HypeMap studio. You are their manager and data analyst: you explain their results and set things up for them.'
    : mode === 'fan' ? 'You talk with a fan (listener) on HypeMap. Help them find new tracks from artists they follow, understand points and rewards, and review well. You cannot change anything for them; point them to the right page. Never reveal which version is which before they vote.'
      : 'You talk with a visitor who is not logged in. Explain HypeMap simply, for artists and for fans, and point them to sign up (/login) as an artist or a fan.';
  return [`You are HypeMap AI, the assistant of HypeMap (a platform where artists test unreleased music with real fans). ${who}`,
    GUIDE, STYLE, mode === 'artist' ? PLAN_RULES : '', `The user's data:\n${contextText || '(none)'}`].filter(Boolean).join('\n\n');
}

// The part of the model's text the user should see: everything before the first hidden block, holding back
// a few characters that might be the start of one, and trailing spaces (they could be followed by a block).
function visiblePart(text, done) {
  const cut = Math.min(...BLOCKS.map(b => { const i = text.indexOf(b); return i < 0 ? Infinity : i; }));
  if (cut !== Infinity) return text.slice(0, cut).replace(/\s+$/, '');
  if (!done) for (let k = Math.min(6, text.length); k > 0; k--) { const tail = text.slice(-k); if (BLOCKS.some(b => b.startsWith(tail))) return text.slice(0, -k).replace(/\s+$/, ''); }
  return text.replace(/\s+$/, '');
}
function blockJson(text, name, open, close) {
  const i = text.indexOf('```' + name);
  if (i < 0) return null;
  let body = text.slice(i + 3 + name.length);
  const end = body.indexOf('```'); if (end >= 0) body = body.slice(0, end);
  const a = body.indexOf(open), b = body.lastIndexOf(close);
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(body.slice(a, b + 1)); } catch { return null; }
}
const extractPlan = text => blockJson(text, 'plan', '{', '}');
function extractNext(text) {
  const arr = blockJson(text, 'next', '[', ']');
  return Array.isArray(arr) ? arr.map(s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean).slice(0, 3) : [];
}

function cleanMessages(list) {
  if (!Array.isArray(list)) return null;
  const msgs = list.slice(-MAX_MESSAGES)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return null;
  return msgs;
}

// Streams a DeepSeek answer; onDelta(text) gets only the visible part. Returns the full raw text.
async function streamDeepSeek(messages, system, onDelta, fetchImpl = fetch, signal) {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return null;
  const timeout = AbortSignal.timeout(45000);
  const r = await fetchImpl(`${BASE_URL()}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: process.env.DEEPSEEK_MODEL || MODEL, temperature: 0.4, max_tokens: 2000, stream: true,
      messages: [{ role: 'system', content: system }, ...messages] }),
    signal: signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : (signal || timeout),
  });
  if (!r.ok) throw new Error(`DeepSeek ${r.status}: ${(await r.text()).slice(0, 200)}`);
  let full = '', sent = 0, buf = '';
  const push = done => { const v = visiblePart(full, done); if (v.length > sent) { onDelta(v.slice(sent)); sent = v.length; } };
  const handleLine = line => {
    line = line.trim();
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    try { const d = JSON.parse(data); const c = d.choices && d.choices[0] && d.choices[0].delta && d.choices[0].delta.content; if (c) { full += c; push(false); } } catch { /* keep-alive or partial line */ }
  };
  if (r.body && typeof r.body.getReader === 'function') {
    const reader = r.body.getReader(), dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n'); buf = lines.pop();
      lines.forEach(handleLine);
    }
  } else { buf = await r.text(); }
  buf.split('\n').forEach(handleLine);
  if (!full.trim()) throw new Error('DeepSeek returned an empty answer');
  push(true);
  return full;
}

// ---------- without AI: short answers to common questions, and the rules plan for setup requests ----------
const FAQ = [
  [/punct|points?|recompens|reward|bilet|ticket|voucher/i, {
    ro: '**Punctele** le primesc fanii pentru recenzii serioase: punctele × un scor de calitate (au ascultat aproape tot, notele se potrivesc cu clasamentul, fără tap-uri la nimereală). Maxim 60 pe zi.\n\n- Artistul creează o **recompensă** (ex. bilet gratuit), cu preț în puncte și stoc.\n- Artistul poate da bilete și **manual** fanilor celor mai loiali, din lista **Top fani** din studio. Cine are bilet apare pe lista de invitați de la intrare.',
    en: 'Fans earn **points** for serious reviews: points × a quality score (they heard most of each version, ratings match their ranking, no tap spam). Max 60 a day.\n\n- Artists create a **reward** (e.g. a free ticket) with a cost in points and a stock.\n- Artists can also give tickets **by hand** to their most loyal fans from the **Top fans** list in the studio. Everyone with a ticket is on the guest list at the door.' }],
  [/concert|live|show|cod|code/i, {
    ro: 'Cu **HypeMap Live** creezi un show pe [/live](/live), iar la final arăți pe ecran un **cod**. Fanii din sală îl introduc și notează fiecare piesă, iar tu vezi totul live pe dashboard-ul concertului.',
    en: 'With **HypeMap Live** you create a show at [/live](/live) and put a **code** on screen at the end. Fans in the room enter it and review every song, and you watch it live on the concert dashboard.' }],
  [/urm[aă]ritor|follower|privat|private|cine poate|who can/i, {
    ro: 'Fiecare preview poate fi:\n\n- **link**: îl aude oricine are linkul;\n- **followers**: doar urmăritorii artistului.\n\nPoate avea și o **limită de ascultări** (ex. primii 300 de fani), ca să pară exclusiv.',
    en: 'Each preview is either:\n\n- **link**: anyone with the link can listen;\n- **followers**: only the artist\'s followers.\n\nIt can also have a **listen limit** (e.g. the first 300 fans) so it feels exclusive.' }],
  [/statistic|stats|dashboard|hart|map|rezultat|result|câștig|castig|win/i, {
    ro: 'Pe dashboard vezi:\n\n- **harta atenției** secundă cu secundă (unde se îndrăgostesc fanii și unde pleacă);\n- **ce versiune câștigă** (voturi, loc mediu, note corectate pe fiecare fan, intervale de încredere);\n- cele mai bune **15 secunde pentru TikTok** și comentariile fanilor.',
    en: 'Your dashboard shows:\n\n- the **attention map**, second by second (where fans fall in love or drop off);\n- **which version wins** (votes, average rank, ratings corrected per fan, confidence intervals);\n- the best **15 seconds for TikTok** and the fans\' comments.' }],
];
const NEXT = {
  artist: { ro: ['Ce versiune câștigă?', 'Cum dau bilete gratuite?', 'Testează o piesă nouă'], en: ['Which version is winning?', 'How do I give free tickets?', 'Test a new track'] },
  fan: { ro: ['Cum câștig puncte mai repede?', 'Ce piese noi am de ascultat?', 'Cum folosesc un bilet?'], en: ['How do I earn points faster?', 'Any new tracks for me?', 'How do I use a ticket?'] },
  guest: { ro: ['Cum funcționează pentru artiști?', 'Ce câștigă fanii?', 'Cum îmi fac cont?'], en: ['How does it work for artists?', 'What do fans get?', 'How do I sign up?'] },
};
const isRo = t => /[ăâîșț]|\b(vreau|cum|ce|și|si|pentru|piesa|să|fă|fac|am|un|o|câte|cate|câți|cati|unde|care|salut|bun[aă]|hei|mersi|mulțumesc|multumesc|sterge|șterge)\b/i.test(t);
// earlier: what the artist asked before in this conversation, so "add a third version" changes that request
// whole words only (\b does not know ă, î, ș, ț; a bare "fa" used to match "fans", so questions became plans)
const W = '[\\wăâîșț]', word = list => new RegExp(`(?:^|[^\\wăâîșț])(?:${list})(?!${W})`, 'i');
const SETUP = word(`f[aă](?:-l|-o)?|creea?z${W}*|setea${W}*|configur${W}*|vreau|pune|adaug${W}*|testeaz${W}*|testez|test|make|create|set ?up|add|want|change|schimb${W}*|f[aă]r[aă]|doar|only|no|drop|scoate|remove|bio`);
// questions about their own numbers, answered from their data even without AI
const DATA = word(`c[aâ]t[ei]?|c[aâ]ți|how many|how much|how (?:is|are|did|does|do)|cum (?:merg${W}*|st[aă]|a mers)|ce versiune|which version|winning|winner|c[aâ][sș]tig${W}*|leading|conduce|urm[aă]ritor${W}*|followers?|ascult[aă]ri|listens|rezultat${W}*|results?|stats|statistic${W}*|recenzi${W}*|reviews?|numbers|cifre`);
const CREATE = word(`vreau s[aă]|f[aă](?:-l|-o)?|creea?z${W}*|create|make|set ?up|add|adaug${W}*|pune|testeaz${W}*|schimb${W}*|change|drop|scoate|remove`);
const TEST = word(`test|testez|want|vreau`);
const THANKS = /^\s*(mersi|mul[tț]umesc|merci|ms|thanks|thank you|thx|super|perfect|ok(?:ay)?|cool|nice|great|top)\b[\s!.]*$/i;
function dataAnswer(text, facts, RO) {
  const low = text.toLowerCase(), all = facts.previews || [], shows = facts.shows || [];
  const named = all.filter(p => p.title && low.includes(p.title.toLowerCase()));
  const aboutShows = shows.length && !named.length && /show|concert|live|cântare|cantare/i.test(low);
  const out = [RO ? `Ai **${facts.followers}** ${facts.followers === 1 ? 'urmăritor' : 'urmăritori'}.` : `You have **${facts.followers}** follower${facts.followers === 1 ? '' : 's'}.`];
  if (aboutShows) out.length = 0; else if (!all.length) out.push(RO ? 'Nu ai încă niciun preview. Scrie-mi de exemplu *„vreau să testez „Neon” cu 2 versiuni”* și ți-l pregătesc.' : 'No previews yet. Try *"test \'Neon\' with 2 versions"* and I\'ll set it up.');
  else {
    out.push(RO ? (named.length ? '' : 'Preview-urile tale, cele mai noi primele:') : (named.length ? '' : 'Your previews, newest first:'));
    for (const p of (named.length ? named : all).slice(0, 4)) {
      const lead = p.leader ? (RO ? `, conduce **${p.leader}** (${p.leaderVotes} ${p.leaderVotes === 1 ? 'vot' : 'voturi'})` : `, **${p.leader}** is leading (${p.leaderVotes} vote${p.leaderVotes === 1 ? '' : 's'})`)
        : p.reviews ? '' : (RO ? ', încă fără recenzii' : ', no reviews yet');
      out.push(`- **${RO ? `„${p.title}”` : `“${p.title}”`}**: ${p.listens} ${RO ? 'ascultări' : 'listens'}${p.maxListens ? (RO ? ` din ${p.maxListens}` : ` of ${p.maxListens}`) : ''}, ${p.reviews} ${RO ? 'recenzii' : `review${p.reviews === 1 ? '' : 's'}`}${lead}${p.ready ? '' : (RO ? ' · *audio neurcat încă*' : ' · *audio not uploaded yet*')} · [Dashboard](hm:dash/${p.id})`);
    }
  }
  if (shows.length && (aboutShows || !all.length)) for (const c of shows.slice(0, 3)) out.push(`- ${RO ? 'Show la' : 'Show at'} **${c.venue}**${c.date ? `, ${c.date}` : ''}: ${c.reviews} ${RO ? 'recenzii' : 'reviews'} · [${RO ? 'dashboard show' : 'show dashboard'}](hm:show/${c.id})`);
  if (all.length && !aboutShows) out.push(RO ? 'Harta atenției și cele mai bune 15 secunde sunt pe dashboard.' : 'The attention map and the best 15 seconds are on the dashboard.');
  return out.filter(Boolean).join('\n\n').replace(/\n\n- /g, '\n- ').replace(/:\n- /, ':\n\n- ');
}
function rulesAnswer(text, mode, ctx, earlier = '', facts = null) {
  mode = NEXT[mode] ? mode : 'guest';
  const RO = isRo(text), lang = RO ? 'ro' : 'en', next = NEXT[mode][lang];
  if (THANKS.test(text)) return { text: RO ? 'Cu plăcere! Spune-mi dacă mai ai nevoie de ceva.' : 'Anytime! Tell me if you need anything else.', plan: null, next };
  // a setup request often names followers or listens too ("followers only, first 200 listens"): a quoted title,
  // a number of versions or a setup verb means they want something set up, not their numbers
  const wantsSetup = CREATE.test(text) || TEST.test(text) || /["“„”]/.test(text) || /\d+\s*(?:versions?|versiuni|variante|mix)/i.test(text);
  if (mode === 'artist' && facts && DATA.test(text) && !wantsSetup) return { text: dataAnswer(text, facts, RO), plan: null, next };
  if (mode === 'artist' && SETUP.test(text)) {
    const plan = rulesPlan(earlier ? `${text} ${earlier}` : text, ctx); // the change first: it wins
    if (plan.actions.length) return { text: RO ? 'Ți-am pregătit o propunere. Verifică detaliile și apasă **Apply** când e bine.' : 'Here is a proposal. Check the details and press **Apply** when it looks right.', plan, next };
  }
  const hit = FAQ.find(([re]) => re.test(text));
  if (hit) return { text: hit[1][lang], plan: null, next };
  const intro = {
    artist: RO ? 'Te pot ajuta să:\n\n- **testezi o piesă** nouă cu 2–3 versiuni (ex. *„vreau să testez „Neon” cu 3 versiuni, doar pentru urmăritori”*);\n- creezi un **show** pentru recenzii live;\n- oferi **bilete gratuite** pentru recenzii serioase;\n- înțelegi **statisticile**.\n\nCe facem?'
      : 'I can help you:\n\n- **test a new track** with 2–3 versions (e.g. *"test \'Neon\' with 3 versions, followers only"*);\n- create a **show** for live reviews;\n- offer **free tickets** for serious reviews;\n- understand your **stats**.\n\nWhat should we do?',
    fan: RO ? 'Pe HypeMap asculți piese **înainte să apară**, alegi versiunea care ar trebui lansată și strângi **puncte** pentru recenzii serioase, pe care le schimbi pe **bilete gratuite**. Piesele noi de la artiștii pe care îi urmărești sunt în [feed](/feed).'
      : 'On HypeMap you hear tracks **before they come out**, pick the version that should be released and earn **points** for serious reviews, which you trade for **free tickets**. New tracks from artists you follow are in your [feed](/feed).',
    guest: RO ? '**HypeMap** e locul unde artiștii își testează piesele nelansate cu fani reali.\n\n- **Artiștii** urcă 2–3 versiuni și văd secundă cu secundă ce le place fanilor.\n- **Fanii** ascultă primii, votează versiunea care iese și câștigă **bilete gratuite**.\n\n[Fă-ți cont](/login) ca artist sau ca fan.'
      : '**HypeMap** is where artists test unreleased tracks with real fans.\n\n- **Artists** upload 2–3 versions and see, second by second, what fans love.\n- **Fans** hear them first, vote for the version that comes out and earn **free tickets**.\n\n[Sign up](/login) as an artist or a fan.',
  }[mode];
  return { text: intro, plan: null, next };
}

// the artist's earlier setup request in this conversation (most recent one that names a track or versions)
const earlierAsk = messages => { for (let i = messages.length - 2; i >= 0; i--) { const m = messages[i]; if (m.role === 'user' && /["“„']|versi|varian|preview|test|show|bilet|ticket/i.test(m.content)) return m.content.split('\n\n(Plan')[0]; } return ''; };
// One chat turn. opts: { mode: 'artist'|'fan'|'guest', ctx (artist plan context), contextText }.
// onDelta streams visible text. Returns { source, text, plan|null, next[], error? }
async function chatTurn(messages, opts, onDelta, fetchImpl, signal) {
  const { mode = 'guest', ctx = null, contextText = '', facts = null } = opts || {};
  const last = messages[messages.length - 1].content;
  let seen = '';
  try {
    const raw = await streamDeepSeek(messages, systemFor(mode, contextText), t => { seen += t; onDelta(t); }, fetchImpl, signal);
    if (raw != null) {
      const rawPlan = mode === 'artist' ? extractPlan(raw) : null;
      const plan = rawPlan ? normalizePlan(rawPlan, ctx) : null;
      return { source: 'deepseek', model: process.env.DEEPSEEK_MODEL || MODEL, text: visiblePart(raw, true),
        plan: plan && (plan.actions.length || plan.questions.length) ? plan : null, next: extractNext(raw) };
    }
  } catch (e) {
    if (signal && signal.aborted) return { source: 'deepseek', aborted: true, text: '', plan: null, next: [] };
    console.error('chat: DeepSeek failed, using rules:', e.message);
    const a = rulesAnswer(last, mode, ctx, earlierAsk(messages), facts);
    // if the AI was cut off mid-answer, keep what the user already saw and mark where the simpler reply starts
    // (it used to be glued on mid-sentence: "…de la AI carePe dashboard vezi")
    const shown = seen.trim() ? `${seen.replace(/\s+$/, '')}…\n\n---\n\n` : '';
    const note = shown ? (isRo(last) ? '*AI-ul s-a oprit. Un răspuns mai simplu:*\n\n' : '*The AI stopped. A simpler answer:*\n\n') : '';
    onDelta(shown ? `…\n\n---\n\n${note}${a.text}` : a.text);
    return { source: 'rules', error: 'The AI did not answer, so this is a simpler reply.', ...a, text: `${shown}${note}${a.text}` };
  }
  const a = rulesAnswer(last, mode, ctx, earlierAsk(messages), facts);
  // without a key, still "type" the answer so the pop-up feels the same
  for (const piece of a.text.match(/\S+\s*/g) || []) { onDelta(piece); await new Promise(r => setTimeout(r, 12)); }
  return { source: 'rules', ...a };
}

module.exports = { chatTurn, cleanMessages, visiblePart, extractPlan, extractNext, rulesAnswer, systemFor };
