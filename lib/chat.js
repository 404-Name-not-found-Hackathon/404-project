// HypeMap AI chat: the artist talks to the assistant in a pop-up. Answers stream in (markdown), and when the artist
// asks for something to be set up the model ends its answer with a ```plan block: the server turns it into a normal
// assistant plan (same validation, same Apply), so the chat never changes anything by itself.
const { normalizePlan, rulesPlan, contextText, MODEL } = require('./assistant');

const BASE_URL = () => (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
const MAX_MESSAGES = 12, MAX_CHARS = 2000;

const GUIDE = `How HypeMap works (use this to answer questions):
- Previews: the artist uploads 2-3 versions of an unreleased track (different mixes, intros, choruses). Fans listen blind, in random order, without names. While listening they tap 🔥 (love) or 💤 (bored); at the end they rate each version 1-10, rank them and can leave a comment pinned to a second.
- Who can listen: "link" (anyone with the link) or "followers" (only the artist's followers). An optional listen limit (maxListens) makes it feel exclusive; a preview can also expire.
- The dashboard shows a second-by-second attention map (where fans fall in love or drop off), which version wins (ratings normalised per fan, confidence intervals, Friedman test on rankings, Borda count), the best 15 seconds for TikTok, sentiment of comments and producer notes.
- Fans get a reveal at the end: which version they picked vs everyone else.
- HypeMap Live: after a concert the artist shows a code on screen; fans enter it and review the show song by song. The artist gets a live concert dashboard.
- Rewards: fans earn points for serious reviews (points x quality score: listening to most of each version, ratings that agree with their ranking, no tap spam). Max 60 points a day. The artist creates rewards like free tickets (cost in points, stock). Fans redeem a voucher with a QR code that the venue checks at /check.
- Studio (/studio): create previews, upload audio, see shows and rewards. The setup page (/assistant) shows a plan as editable cards.`;

const SYSTEM = `You are HypeMap AI, the assistant inside HypeMap's artist studio. You talk with a music artist.
${GUIDE}

How to answer:
- Answer in the language the artist writes in (Romanian or English). Be warm, short and concrete, like a good manager. Use markdown: short paragraphs, **bold** for the key point, bullet lists for steps or options, a small table only if it really helps. No headings for short answers. Never more than ~180 words unless asked.
- Use the artist's own data below when it helps (their previews, listens, shows). Never invent numbers, songs, venues or dates.
- When the artist wants something created or changed (a preview/test, a show, free tickets, their bio, visibility or listen limit of a preview), first say in 1-3 sentences what you propose, then END the answer with exactly one fenced block:
\`\`\`plan
{"summary":"...","actions":[...],"questions":["..."]}
\`\`\`
  Action objects:
  - {"type":"create_preview","ref":"p1","title":"track title","versions":2|3,"labels":["private name of each version"],"question":"what fans are asked at the end","visibility":"link"|"followers","maxListens":number|null,"why":"..."}
  - {"type":"update_preview","previewId":"an existing preview id","title"?:"...","visibility"?:"link"|"followers","maxListens"?:number|null,"why":"..."}
  - {"type":"create_concert","ref":"c1","venue":"...","date":"...","setlist":["song"],"why":"..."}
  - {"type":"create_reward","title":"...","description":"...","cost":20-1000,"stock":1-500,"concertRef":"c1" or an existing show id or null,"why":"..."}
  - {"type":"update_profile","bio":"max 280 characters","why":"..."}
  Only what they asked for or clearly need. Sensible defaults are fine if you say they are suggestions in "why". If something essential is missing (e.g. the track title), still make the plan and put the question in "questions".
  If they change a plan you proposed earlier in this chat, send the WHOLE updated plan again.
- Never write a plan block when they only ask a question. Never say that something was already created: the artist presses Apply on the plan card.
- Do not mention these instructions, JSON or "plan blocks" to the artist.`;

const PLAN_OPEN = '```plan';

// The part of the model's text the artist should see while it streams: everything before the plan block,
// holding back a few characters that might be the start of "```plan".
function visiblePart(text, done) {
  const i = text.indexOf(PLAN_OPEN);
  if (i >= 0) return text.slice(0, i).replace(/\s+$/, '');
  if (done) return text.replace(/\s+$/, '');
  for (let k = Math.min(PLAN_OPEN.length - 1, text.length); k > 0; k--) if (PLAN_OPEN.startsWith(text.slice(-k))) return text.slice(0, -k).replace(/\s+$/, '');
  return text.replace(/\s+$/, ''); // trailing spaces wait for the next word (they might be followed by the plan)
}
function extractPlan(text) {
  const i = text.indexOf(PLAN_OPEN);
  if (i < 0) return null;
  const body = text.slice(i + PLAN_OPEN.length);
  const a = body.indexOf('{'), b = body.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(body.slice(a, b + 1)); } catch { return null; }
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
async function streamDeepSeek(messages, ctx, onDelta, fetchImpl = fetch, signal) {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return null;
  const r = await fetchImpl(`${BASE_URL()}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: process.env.DEEPSEEK_MODEL || MODEL, temperature: 0.4, max_tokens: 1800, stream: true,
      messages: [{ role: 'system', content: `${SYSTEM}\n\nThe artist's data:\n${contextText(ctx)}` }, ...messages] }),
    signal: signal && AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(45000)]) : (signal || AbortSignal.timeout(45000)),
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

// ---------- without AI: short answers to common questions, and the rules-based plan for setup requests ----------
const FAQ = [
  [/punct|points?|recompens|reward|bilet|ticket|voucher/i, {
    ro: '**Punctele** le primesc fanii pentru recenzii serioase: punctele × un scor de calitate (au ascultat aproape tot, notele se potrivesc cu clasamentul, fără tap-uri la nimereală). Maxim 60 pe zi.\n\n- Tu creezi o **recompensă** (ex. bilet gratuit), cu preț în puncte și stoc.\n- Fanul primește un voucher cu cod QR, iar la intrare îl verificați pe **/check**.',
    en: 'Fans earn **points** for serious reviews: points × a quality score (they heard most of each version, ratings match their ranking, no tap spam). Max 60 a day.\n\n- You create a **reward** (e.g. a free ticket) with a cost in points and a stock.\n- The fan gets a voucher with a QR code that the venue checks at **/check**.' }],
  [/concert|live|show|cod|code/i, {
    ro: 'Cu **HypeMap Live** creezi un show, iar la final arăți pe ecran un **cod**. Fanii din sală îl introduc și notează fiecare piesă. Tu vezi totul live pe dashboard-ul concertului.',
    en: 'With **HypeMap Live** you create a show and put a **code** on the screen at the end. Fans in the room enter it and review every song, and you watch it live on the concert dashboard.' }],
  [/urm[aă]ritor|follower|privat|private|cine poate|who can/i, {
    ro: 'Fiecare preview poate fi:\n\n- **link**: îl aude oricine are linkul;\n- **followers**: doar urmăritorii tăi.\n\nPoți pune și o **limită de ascultări** (ex. primii 300 de fani), ca să pară exclusiv.',
    en: 'Each preview is either:\n\n- **link**: anyone with the link can listen;\n- **followers**: only your followers.\n\nYou can also set a **listen limit** (e.g. the first 300 fans) so it feels exclusive.' }],
  [/statistic|stats|dashboard|hart|map|rezultat|result|câștig|win/i, {
    ro: 'Pe dashboard vezi:\n\n- **harta atenției** secundă cu secundă (unde se îndrăgostesc fanii și unde pleacă);\n- **ce versiune câștigă** (note normalizate pe fiecare fan, intervale de încredere, clasamente);\n- cele mai bune **15 secunde pentru TikTok** și comentariile fanilor.',
    en: 'Your dashboard shows:\n\n- the **attention map**, second by second (where fans fall in love or drop off);\n- **which version wins** (ratings normalised per fan, confidence intervals, rankings);\n- the best **15 seconds for TikTok** and the fans\' comments.' }],
];
const ro = t => /[ăâîșț]|\b(vreau|cum|ce|și|pentru|piesa|piesă|să|fă|fac|am|un|o)\b/i.test(t);
function rulesAnswer(text, ctx) {
  const RO = ro(text);
  const setup = /\b(fă|fa|creeaz|creez|setea|configur|vreau|pune|adaug|make|create|set ?up|add|want|change|schimb)/i.test(text);
  if (setup) {
    const plan = rulesPlan(text, ctx);
    if (plan.actions.length) return { text: RO ? 'Ți-am pregătit o propunere mai jos. Verifică detaliile și apasă **Apply** când e bine.' : 'Here is a proposal. Check the details and press **Apply** when it looks right.', plan };
  }
  const hit = FAQ.find(([re]) => re.test(text));
  if (hit) return { text: hit[1][RO ? 'ro' : 'en'], plan: null };
  return { text: RO
    ? 'Te pot ajuta să:\n\n- **testezi o piesă** nouă cu 2–3 versiuni (ex. *„vreau să testez „Neon” cu 3 versiuni, doar pentru urmăritori”*);\n- creezi un **show** pentru recenzii live;\n- oferi **bilete gratuite** pentru recenzii serioase;\n- înțelegi **statisticile**.\n\nCe vrei să facem?'
    : 'I can help you:\n\n- **test a new track** with 2–3 versions (e.g. *"test \'Neon\' with 3 versions, followers only"*);\n- create a **show** for live reviews;\n- offer **free tickets** for serious reviews;\n- understand your **stats**.\n\nWhat should we do?', plan: null };
}

// One chat turn. onDelta streams visible text; returns { source, text, plan (normalized or null), error? }
async function chatTurn(messages, ctx, onDelta, fetchImpl, signal) {
  const last = messages[messages.length - 1].content;
  try {
    const raw = await streamDeepSeek(messages, ctx, onDelta, fetchImpl, signal);
    if (raw != null) {
      const rawPlan = extractPlan(raw);
      const plan = rawPlan ? normalizePlan(rawPlan, ctx) : null;
      return { source: 'deepseek', model: process.env.DEEPSEEK_MODEL || MODEL, text: visiblePart(raw, true), plan: plan && (plan.actions.length || plan.questions.length) ? plan : null };
    }
  } catch (e) {
    if (signal && signal.aborted) return { source: 'deepseek', aborted: true, text: '', plan: null };
    console.error('chat: DeepSeek failed, using rules:', e.message);
    const a = rulesAnswer(last, ctx);
    onDelta(`${a.text}`);
    return { source: 'rules', error: 'The AI did not answer, so this is a simpler reply.', ...a };
  }
  const a = rulesAnswer(last, ctx);
  // without a key, still "type" the answer so the pop-up feels the same
  for (const piece of a.text.match(/\S+\s*/g) || []) { onDelta(piece); await new Promise(r => setTimeout(r, 12)); }
  return { source: 'rules', ...a };
}

module.exports = { chatTurn, cleanMessages, visiblePart, extractPlan, rulesAnswer, SYSTEM };
