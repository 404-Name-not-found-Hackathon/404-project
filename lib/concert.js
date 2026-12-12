// Live-show reviews: fans who were at the concert rate the songs and the show.
// Output: setlist ranking (Bayesian average + 95% CI), show criteria, what to keep / rework.
const S = require('./stats');

const SHOW_CRITERIA = [
  { key: 'sound', label: 'Sound', emoji: '🔊' },
  { key: 'energy', label: 'Energy', emoji: '⚡' },
  { key: 'setlist', label: 'Setlist', emoji: '📋' },
  { key: 'crowd', label: 'Crowd connection', emoji: '🙌' },
];
const SONG_TAGS = { 'sing-along': '🎤 Sing-along', 'best-moment': '🌟 Best moment', mosh: '🤘 Crowd went wild', chills: '🥶 Chills',
  'too-long': '🐌 Too long', 'sound-issues': '🔇 Sound issues', 'bathroom-break': '🚻 Bathroom break' };
const r2 = x => S.round(x, 2), r3 = x => S.round(x, 3);

function analyzeConcert(concert, reviews) {
  const songRows = [];
  reviews.forEach((rv, i) => {
    for (const [k, s] of Object.entries(rv.songs || {}))
      if (Number.isInteger(s.score) && s.score >= 1 && s.score <= 5 && +k < concert.setlist.length)
        songRows.push({ rater: rv.fanId || `r${i}`, song: +k, value: s.score, tags: s.tags || [] });
  });
  const norm = S.normalizeRaters(songRows);
  const gm = songRows.length ? S.mean(songRows.map(r => r.value)) : 3;

  const songs = concert.setlist.map((title, i) => {
    const rs = norm.filter(r => r.song === i), ci = S.meanCI(rs.map(r => r.adjusted)), tags = {};
    for (const r of rs) for (const t of r.tags) if (SONG_TAGS[t]) tags[t] = (tags[t] || 0) + 1;
    return { idx: i, title, n: rs.length, mean: r2(S.mean(rs.map(r => r.value))), adjusted: r2(ci.mean), low: r2(ci.low), high: r2(ci.high),
      bayes: r2(S.bayesAvg(rs.map(r => r.adjusted), gm)),
      tags: Object.entries(tags).sort((a, b) => b[1] - a[1]).map(([t, k]) => ({ tag: t, label: SONG_TAGS[t], count: k })) };
  });
  const ranked = [...songs].filter(s => s.n).sort((a, b) => b.bayes - a.bayes);

  const criteria = SHOW_CRITERIA.map(c => {
    const xs = reviews.map(r => r.criteria && r.criteria[c.key]).filter(x => Number.isInteger(x) && x >= 1 && x <= 5);
    const ci = S.meanCI(xs);
    return { ...c, n: xs.length, mean: r2(ci.mean), low: r2(ci.low), high: r2(ci.high) };
  });

  // Each song against the rest of the set: significantly above / below the show average?
  const verdicts = songs.map(s => {
    const mine = norm.filter(r => r.song === s.idx).map(r => r.adjusted), rest = norm.filter(r => r.song !== s.idx).map(r => r.adjusted);
    const w = S.welch(mine, rest);
    const v = !w || w.p >= 0.05 ? 'keep' : w.diff > 0 ? 'highlight' : 'rework';
    return { idx: s.idx, verdict: v, p: w ? r3(w.p) : null, diff: w ? r2(w.diff) : null };
  });

  const findings = [];
  if (ranked.length) {
    findings.push(`Crowd favourite: “${ranked[0].title}” (${ranked[0].adjusted} / 5, 95% CI ${ranked[0].low ?? '–'}–${ranked[0].high ?? '–'}). Close the show with it.`);
    const hi = verdicts.filter(v => v.verdict === 'highlight').map(v => `“${songs[v.idx].title}”`);
    const lo = verdicts.filter(v => v.verdict === 'rework').map(v => `“${songs[v.idx].title}”`);
    if (hi.length) findings.push(`Significantly above the rest of the set (p < 0.05): ${hi.join(', ')}.`);
    if (lo.length) findings.push(`Significantly below the rest of the set: ${lo.join(', ')}. Rework the live arrangement or move it.`);
  }
  const weakest = criteria.filter(c => c.n).sort((a, b) => a.mean - b.mean)[0];
  if (weakest && weakest.mean < 3.6) findings.push(`${weakest.emoji} ${weakest.label} scored lowest (${weakest.mean} / 5). Fix this first for the next show.`);
  const comments = reviews.filter(r => r.comment).map(r => ({ text: r.comment, sentiment: S.sentiment(r.comment), at: r.at }))
    .sort((a, b) => b.at - a.at).slice(0, 30);

  return { reviews: reviews.length, songs, ranked: ranked.map(s => s.idx), criteria, verdicts, findings, comments,
    showCriteria: SHOW_CRITERIA, songTags: SONG_TAGS };
}

module.exports = { analyzeConcert, SHOW_CRITERIA, SONG_TAGS };
