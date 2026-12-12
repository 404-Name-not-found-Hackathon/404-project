// Turns raw fan sessions into per-second attention data for the artist dashboard.
// Pure function: easy to unit-test and to extend (e.g. send `insights` to an LLM).

const CLIP_LEN = 15;   // length of the suggested TikTok/Reels clip, seconds
const ZONE_LEN = 5;    // width of a "drop zone", seconds

function fmt(s) { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

function bestWindow(arr, len, score) {
  let best = { start: 0, value: -Infinity };
  for (let s = 0; s + len <= arr.length || s === 0; s++) {
    let v = 0;
    for (let i = s; i < Math.min(arr.length, s + len); i++) v += score(i);
    if (v > best.value) best = { start: s, value: v };
    if (s + len >= arr.length) break;
  }
  return { start: best.start, end: Math.min(arr.length, best.start + len), value: best.value };
}

// Rank stats from full rankings (best first): average place, how often 1st, places histogram, Borda points.
// firsts counts the fan's favourite, which is ranking[0] (old sessions only have favorite).
function rankStats(nv, sessions) {
  const full = sessions.filter(s => Array.isArray(s.ranking) && s.ranking.length === nv);
  return Array.from({ length: nv }, (_, v) => {
    const rankDist = new Array(nv).fill(0);
    let sum = 0, borda = 0;
    for (const s of full) { const place = s.ranking.indexOf(v); rankDist[place]++; sum += place + 1; borda += nv - 1 - place; }
    return { avgRank: full.length ? Math.round((sum / full.length) * 100) / 100 : null, firsts: sessions.filter(s => s.favorite === v).length,
      rankDist, borda, rankings: full.length };
  });
}

function aggregate(test, sessions) {
  const ranks = rankStats(test.versions.length, sessions);
  const versions = test.versions.map((ver, v) => {
    const listened = sessions.filter(s => s.reached && s.reached[v] != null);
    // Taps after the end of the track (late clicks, buggy clients) are ignored, not piled on the last second.
    const evs = sessions.flatMap(s => (s.events || []).filter(e => e.v === v && !(ver.duration && e.t > ver.duration + 0.5)));
    const maxSeen = Math.max(0, ...listened.map(s => s.reached[v]), ...evs.map(e => e.t));
    const duration = ver.duration || Math.ceil(maxSeen) || 1;
    const n = Math.max(1, Math.ceil(duration));

    const love = new Array(n).fill(0), drop = new Array(n).fill(0);
    for (const e of evs) {
      const i = Math.min(n - 1, Math.floor(e.t));
      (e.type === 'love' ? love : drop)[i]++;
    }
    // retention[s] = share of listeners still listening at second s
    const retention = Array.from({ length: n }, (_, s) =>
      listened.length ? listened.filter(x => x.reached[v] >= Math.min(s + 1, duration - 0.5)).length / listened.length : 0);

    const completion = listened.length
      ? listened.reduce((a, x) => a + Math.min(1, x.reached[v] / duration), 0) / listened.length : 0;
    const votes = sessions.filter(s => s.favorite === v).length;

    const clip = bestWindow(love, Math.min(CLIP_LEN, n), i => love[i] - 0.5 * drop[i]);
    const zones = [];
    const used = new Array(n).fill(false);
    // greedy: pick up to 3 non-overlapping windows where people tapped "losing me" or left
    for (let k = 0; k < 3; k++) {
      const z = bestWindow(drop, Math.min(ZONE_LEN, n), i => used[i] ? -1e9 :
        drop[i] + 2 * listened.length * Math.max(0, (retention[i - 1] ?? 1) - retention[i]));
      if (z.value <= 0) break;
      for (let i = z.start; i < z.end; i++) used[i] = true;
      zones.push({ start: z.start, end: z.end, drops: drop.slice(z.start, z.end).reduce((a, b) => a + b, 0) });
    }
    zones.sort((a, b) => a.start - b.start);

    return {
      idx: v, label: ver.label, duration, listeners: listened.length, votes, ...ranks[v],
      loveTotal: evs.filter(e => e.type === 'love').length,
      dropTotal: evs.filter(e => e.type === 'drop').length,
      completion, love, drop, retention,
      bestClip: clip.value > 0 ? { start: clip.start, end: clip.end } : null,
      dropZones: zones,
    };
  });

  const totalVotes = versions.reduce((a, v) => a + v.votes, 0);
  // Winner: most 1st places; ties broken by the better (lower) average rank, then completion, then love taps.
  const avg = v => v.avgRank == null ? Infinity : v.avgRank;
  const ranked = [...versions].sort((a, b) => (b.votes - a.votes) || (avg(a) - avg(b)) || (b.completion - a.completion) || (b.loveTotal - a.loveTotal));
  const winner = sessions.length ? ranked[0].idx : null;

  const insights = [];
  if (winner != null) {
    const w = versions[winner];
    const share = totalVotes ? Math.round(100 * w.votes / totalVotes) : 0;
    insights.push(`${w.label} wins: ${share}% of fans picked it and they listened to ${Math.round(100 * w.completion)}% of it on average.`);
    if (w.bestClip) insights.push(`Best clip for TikTok/Reels: ${w.label} ${fmt(w.bestClip.start)}–${fmt(w.bestClip.end)}.`);
    for (const v of versions) for (const z of v.dropZones.slice(0, 1))
      insights.push(`${v.label}: attention drops around ${fmt(z.start)}–${fmt(z.end)}. Consider tightening that section.`);
  }

  return { sessions: sessions.length, totalVotes, winner, versions, insights };
}

module.exports = { aggregate, fmt, rankStats };
