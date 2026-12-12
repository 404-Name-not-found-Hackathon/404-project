// Producer notes from the attention data, written by Claude.
// Needs ANTHROPIC_API_KEY. Without it (or if the call fails) we fall back to
// rule-based notes so the demo never breaks.
const { fmt } = require('./aggregate');

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const BASE_URL = process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com';

// Compact, readable summary of the results: this is all the model sees.
function summarize(test, results) {
  const lines = [`Track: "${test.title}" by ${test.artist}. ${results.sessions} fans did a blind test of ${results.versions.length} versions.`];
  for (const v of results.versions) {
    const at = p => Math.round(100 * (v.retention[Math.min(v.retention.length - 1, Math.floor(v.duration * p))] || 0));
    const peaks = v.love.map((c, s) => [s, c]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s, c]) => `${fmt(s)} (${c} taps)`);
    lines.push([
      `- ${v.label}: ${fmt(v.duration)} long, ${v.votes} votes, avg ${Math.round(100 * v.completion)}% listened.`,
      `  Still listening at 25/50/75%: ${at(0.25)}% / ${at(0.5)}% / ${at(0.75)}%.`,
      `  Love taps: ${v.loveTotal}, strongest at ${peaks.join(', ') || 'none'}. "Losing me" taps: ${v.dropTotal}.`,
      `  Drop zones: ${v.dropZones.map(z => `${fmt(z.start)}-${fmt(z.end)} (${z.drops} taps)`).join(', ') || 'none'}.`,
      `  Best 15s clip: ${v.bestClip ? `${fmt(v.bestClip.start)}-${fmt(v.bestClip.end)}` : 'none'}.`,
    ].join('\n'));
  }
  if (results.winner != null) lines.push(`Most voted: ${results.versions[results.winner].label}.`);
  return lines.join('\n');
}

function fallbackNotes(results) {
  if (!results.sessions) return [];
  const w = results.versions[results.winner];
  const notes = [{ title: `Release ${w.label}`, detail: results.insights[0] }];
  const worst = [...results.versions].sort((a, b) => a.completion - b.completion)[0];
  const z = worst.dropZones[0];
  if (z) notes.push({ title: `Fix ${fmt(z.start)}–${fmt(z.end)} in ${worst.label}`,
    detail: `${z.drops} fans tapped "losing me" or left there. Try cutting or shortening that section.` });
  if (w.bestClip) notes.push({ title: 'Use this clip for socials',
    detail: `${w.label} ${fmt(w.bestClip.start)}–${fmt(w.bestClip.end)} got the most love taps. Lead your TikTok/Reels teaser with it.` });
  return notes;
}

async function producerNotes(test, results) {
  if (!results.sessions) return { source: 'none', notes: [] };
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { source: 'rules', notes: fallbackNotes(results) };

  const prompt = `You are an experienced music producer and A&R advising an independent artist before release.
Here is data from a blind listening test of unreleased versions of their track. Fans tapped "love this" or "losing me" while listening.

${summarize(test, results)}

Give exactly 3 concrete, actionable recommendations, the way a producer would say them in the studio: which version to release, what to cut or change and at which timestamp, and what to use for promotion. Reference timestamps. Be specific and brief. Don't invent facts beyond the data.
Reply ONLY with JSON: [{"title": "max 8 words", "detail": "1-2 sentences"}]`;

  try {
    const r = await fetch(`${BASE_URL}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: 600, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(`API ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const data = await r.json();
    const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    const json = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
    const notes = json.slice(0, 3).map(n => ({ title: String(n.title || '').slice(0, 80), detail: String(n.detail || '').slice(0, 400) }))
      .filter(n => n.title && n.detail);
    if (!notes.length) throw new Error('Empty answer');
    return { source: 'ai', notes };
  } catch (err) {
    console.error('AI notes failed, using rules:', err.message);
    return { source: 'rules', notes: fallbackNotes(results) };
  }
}

module.exports = { producerNotes, summarize, fallbackNotes };
