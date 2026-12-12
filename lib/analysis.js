// Turns fan ratings, notes and votes into statistics the artist can trust:
// rater-corrected scores with 95% confidence intervals, significance tests and sentiment.
const S = require('./stats');
const { rankStats } = require('./aggregate');

const CRITERIA = [
  { key: 'hook', label: 'Hook', emoji: '🪝' },
  { key: 'vocals', label: 'Vocals', emoji: '🎤' },
  { key: 'production', label: 'Production', emoji: '🎛️' },
  { key: 'vibe', label: 'Vibe', emoji: '✨' },
];
// What fans rate on a preview: the artist picks (an instrumental has no vocals). Old previews: all four.
const criteriaFor = test => (Array.isArray(test.criteria) ? CRITERIA.filter(c => test.criteria.includes(c.key)) : CRITERIA);
const NOTE_TAGS = {
  hook: '🪝 Hook', 'beat-drop': '💥 Beat drop', vocals: '🎤 Vocals', lyrics: '📝 Lyrics', chills: '🥶 Chills',
  vibe: '✨ Vibe', 'too-long': '🐌 Too long', boring: '😴 Boring', 'muddy-mix': '🌫️ Muddy mix', repetitive: '🔁 Repetitive', 'off-key': '🎵 Off-key',
};
const fmt = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const r2 = x => S.round(x, 2), r3 = x => S.round(x, 3);
const pText = p => (p == null ? '' : p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`);

function analyze(test, sessions) {
  const nv = test.versions.length, labels = test.versions.map(v => v.label), CRIT = criteriaFor(test);

  // ---------- ratings ----------
  const rows = [];
  sessions.forEach((s, si) => {
    for (const [v, r] of Object.entries(s.ratings || {})) for (const c of CRIT) {
      const x = r && r[c.key];
      if (Number.isInteger(x) && x >= 1 && x <= 5 && +v < nv) rows.push({ rater: s.fanId || `s${si}`, v: +v, c: c.key, value: x });
    }
  });
  const norm = S.normalizeRaters(rows);
  const globalMean = rows.length ? S.mean(rows.map(r => r.value)) : 3;

  const versions = test.versions.map((ver, v) => {
    const criteria = CRIT.map(c => {
      const raw = norm.filter(r => r.v === v && r.c === c.key);
      const ci = S.meanCI(raw.map(r => r.value)), adj = S.meanCI(raw.map(r => r.adjusted));
      return { key: c.key, n: raw.length, mean: r2(ci.mean), adjusted: r2(adj.mean), low: r2(adj.low), high: r2(adj.high),
        bayes: raw.length ? r2(S.bayesAvg(raw.map(r => r.adjusted), globalMean)) : null };
    });
    const all = norm.filter(r => r.v === v), overall = S.meanCI(all.map(r => r.adjusted));
    const raters = new Set(all.map(r => r.rater)).size;
    return { idx: v, label: ver.label, raters, criteria,
      overall: { mean: r2(overall.mean), low: r2(overall.low), high: r2(overall.high),
        bayes: all.length ? r2(S.bayesAvg(all.map(r => r.adjusted), globalMean, 5 * Math.max(1, CRIT.length))) : null } };
  });

  // best vs runner-up on every criterion (Welch t-test on rater-corrected scores)
  const comparisons = CRIT.map(c => {
    const ranked = versions.map(v => ({ v: v.idx, xs: norm.filter(r => r.v === v.idx && r.c === c.key).map(r => r.adjusted) }))
      .filter(x => x.xs.length).sort((a, b) => S.mean(b.xs) - S.mean(a.xs));
    if (ranked.length < 2) return { key: c.key, best: ranked[0] ? ranked[0].v : null, test: null, significant: false };
    const w = S.welch(ranked[0].xs, ranked[1].xs);
    return { key: c.key, best: ranked[0].v, runnerUp: ranked[1].v,
      test: w && { t: r2(w.t), df: S.round(w.df, 1), p: r3(w.p), diff: r2(w.diff) }, significant: !!(w && w.p < 0.05) };
  });

  // ---------- votes ----------
  const counts = Array.from({ length: nv }, (_, v) => sessions.filter(s => s.favorite === v).length);
  const voters = counts.reduce((a, b) => a + b, 0);
  const chi = S.chiSquareUniform(counts);
  const votes = { counts, total: voters,
    shares: counts.map(k => { const w = S.wilson(k, voters); return { share: r3(w.p), low: r3(w.low), high: r3(w.high) }; }),
    chiSquare: chi && { x2: r2(chi.x2), df: chi.df, p: r3(chi.p) }, significant: !!(chi && chi.p < 0.05) };

  // ---------- full rankings (1st, 2nd, 3rd) ----------
  const rs = rankStats(nv, sessions);
  const fullRankings = sessions.filter(s => Array.isArray(s.ranking) && s.ranking.length === nv).map(s => s.ranking);
  const fr = S.friedman(fullRankings, nv);
  const ranking = { count: fullRankings.length,
    versions: rs.map((r, v) => ({ idx: v, label: labels[v], avgRank: r.avgRank, firsts: r.firsts, rankDist: r.rankDist, borda: r.borda })),
    friedman: fr && { x2: r2(fr.x2), df: fr.df, p: r3(fr.p), n: fr.n }, significant: !!(fr && fr.p < 0.05),
    winnerRule: 'Most 1st places; ties broken by the better average rank, then by how much of it fans listened to.' };

  // ---------- notes on the timeline ----------
  const notes = [];
  for (const s of sessions) for (const n of s.notes || []) {
    if (!(n.v >= 0 && n.v < nv)) continue;
    notes.push({ v: n.v, t: S.round(n.t, 1), text: n.text || '', tag: n.tag || null, tagLabel: NOTE_TAGS[n.tag] || null,
      sentiment: S.sentiment(n.text, n.tag) });
  }
  notes.sort((a, b) => a.v - b.v || a.t - b.t);
  const noteStats = test.versions.map((_, v) => {
    const mine = notes.filter(n => n.v === v), tags = {};
    for (const n of mine) if (n.tag) tags[n.tag] = (tags[n.tag] || 0) + 1;
    return { v, total: mine.length,
      positive: mine.filter(n => n.sentiment === 'positive').length, negative: mine.filter(n => n.sentiment === 'negative').length,
      topTags: Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([tag, k]) => ({ tag, label: NOTE_TAGS[tag] || tag, count: k })) };
  });

  // ---------- findings in plain words ----------
  const findings = [];
  if (votes.total >= 2) {
    const top = counts.indexOf(Math.max(...counts)), sh = votes.shares[top];
    findings.push(votes.significant
      ? `${labels[top]} is the real favourite: ${Math.round(sh.share * 100)}% of votes (95% CI ${Math.round(sh.low * 100)}–${Math.round(sh.high * 100)}%). The difference is statistically significant (χ² = ${votes.chiSquare.x2}, ${pText(votes.chiSquare.p)}).`
      : `${labels[top]} leads with ${Math.round(sh.share * 100)}% of votes, but it is not significant yet (χ² ${pText(votes.chiSquare && votes.chiSquare.p)}). Get more fans before deciding.`);
  }
  for (const c of comparisons) {
    if (!c.test) continue;
    const crit = CRITERIA.find(x => x.key === c.key);
    if (c.significant) findings.push(`${crit.emoji} ${crit.label}: ${labels[c.best]} beats ${labels[c.runnerUp]} by ${c.test.diff} points (Welch t = ${c.test.t}, ${pText(c.test.p)}).`);
  }
  const ranked = versions.filter(v => v.overall.bayes != null).sort((a, b) => b.overall.bayes - a.overall.bayes);
  if (ranked.length) findings.push(`Best rated overall, after correcting for harsh and generous fans: ${ranked[0].label} (${ranked[0].overall.mean} / 5, 95% CI ${ranked[0].overall.low ?? '–'}–${ranked[0].overall.high ?? '–'}).`);
  for (const ns of noteStats) {
    if (!ns.total) continue;
    const neg = notes.filter(n => n.v === ns.v && n.sentiment === 'negative');
    if (neg.length >= 2) {
      const t = S.mean(neg.map(n => n.t));
      findings.push(`${labels[ns.v]}: ${neg.length} negative comments, mostly around ${fmt(t)}${ns.topTags[0] ? ` (top tag: ${ns.topTags[0].label})` : ''}.`);
    }
  }

  if (fr) {
    const order = ranking.versions.filter(v => v.avgRank != null).sort((a, b) => a.avgRank - b.avgRank);
    findings.splice(votes.total >= 2 ? 1 : 0, 0, ranking.significant
      ? `Fans agree on the order (Friedman χ² = ${r2(fr.x2)}, ${pText(fr.p)}): ${order.map(v => `${v.label} (avg. place ${v.avgRank})`).join(' > ')}.`
      : `Average place: ${order.map(v => `${v.label} ${v.avgRank}`).join(', ')}. The order could still be chance (Friedman ${pText(fr.p)}).`);
  }

  return { ranking, criteria: CRIT, noteTags: NOTE_TAGS, ratingsCount: rows.length, raters: new Set(rows.map(r => r.rater)).size,
    globalMean: r2(globalMean), versions, comparisons, votes, notes, noteStats, findings };
}

// What a fan sees after voting: what they picked, how everyone else voted, their taste profile.
function fanReveal(test, sessions, me) {
  const nv = test.versions.length, counts = Array.from({ length: nv }, (_, v) => sessions.filter(s => s.favorite === v).length);
  const total = counts.reduce((a, b) => a + b, 0);
  const res = { total, versions: test.versions.map((v, i) => ({ idx: i, label: v.label, votes: counts[i], share: total ? counts[i] / total : 0 })) };
  if (!me) return res;
  res.myPick = me.favorite;
  res.fanNumber = sessions.indexOf(me) + 1 || null; // "you're fan #N", also for a fan who comes back later
  // the fan's own order next to the crowd's (by average place; versions never fully ranked go last)
  res.myRanking = Array.isArray(me.ranking) ? me.ranking : me.favorite != null ? [me.favorite] : null;
  const rs = rankStats(nv, sessions);
  res.crowdRanking = rs.map((r, v) => ({ idx: v, label: test.versions[v].label, avgRank: r.avgRank, firsts: r.firsts }))
    .sort((a, b) => (a.avgRank ?? Infinity) - (b.avgRank ?? Infinity) || b.firsts - a.firsts).map(x => x.idx);
  res.versions.forEach((x, v) => { x.avgRank = rs[v].avgRank; x.firsts = rs[v].firsts; });
  res.agree = me.favorite != null && total ? counts[me.favorite] / total : null;
  const myLove = (me.events || []).filter(e => e.type === 'love'), myDrop = (me.events || []).filter(e => e.type === 'drop');
  const avgLove = S.mean(sessions.map(s => (s.events || []).filter(e => e.type === 'love').length));
  const ratings = Object.values(me.ratings || {}).flatMap(r => CRITERIA.map(c => r[c.key]).filter(Number.isInteger));
  const allRatings = sessions.flatMap(s => Object.values(s.ratings || {}).flatMap(r => CRITERIA.map(c => r[c.key]).filter(Number.isInteger)));
  const myMean = S.mean(ratings), allMean = S.mean(allRatings);
  // simple, explainable badges
  let badge;
  if (res.agree != null && res.agree >= 0.5) badge = { emoji: '🎯', name: 'Hitmaker ear', text: 'You picked what most fans picked. You know a hit when you hear one.' };
  else if (res.agree != null && res.agree < 0.25) badge = { emoji: '💎', name: 'Underground scout', text: 'You went against the crowd. Labels pay people for that kind of taste.' };
  else badge = { emoji: '🎧', name: 'Balanced listener', text: 'Your pick sits right between the crowd and the niche.' };
  const traits = [];
  if (myLove.length > avgLove * 1.4 && myLove.length >= 3) traits.push('🔥 Generous with the love');
  if (myDrop.length >= 2) traits.push('✂️ Sharp editor');
  if (isFinite(myMean) && isFinite(allMean)) traits.push(myMean < allMean - 0.4 ? '🧐 Tough critic' : myMean > allMean + 0.4 ? '🥰 Easy to please' : '⚖️ Fair judge');
  if ((me.notes || []).length >= 2) traits.push('📝 Detail hunter');
  res.badge = badge; res.traits = traits;
  return res;
}

module.exports = { analyze, fanReveal, CRITERIA, criteriaFor, NOTE_TAGS };
