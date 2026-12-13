const test = require('node:test');
const assert = require('node:assert');
const S = require('../lib/stats');
const { analyze, fanReveal } = require('../lib/analysis');
const { analyzeConcert } = require('../lib/concert');
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('t critical values and p-values match the tables', () => {
  near(S.tCrit(9), 2.262); near(S.tCrit(29), 2.045); near(S.tCrit(1), 12.706, 0.01);
  near(S.chiSqSurvival(3.841, 1), 0.05); near(S.chiSqSurvival(5.991, 2), 0.05);
});

test('Welch t-test matches the textbook example', () => {
  const a = [27.5, 21, 19, 23.6, 17, 17.9, 16.9, 20.1, 21.9, 22.6, 23.1, 19.6, 19, 21.7, 21.4];
  const b = [27.1, 22, 20.8, 23.4, 23.4, 23.5, 25.8, 22, 24.8, 20.2, 21.9, 22.1, 22.9, 20.5, 24.4];
  const w = S.welch(a, b);
  near(w.t, -2.4554); near(w.df, 24.9885); near(w.p, 0.02138, 1e-4);
});

test('confidence interval, Bayesian average and Wilson interval', () => {
  const ci = S.meanCI([4, 5, 3, 4, 5]);
  near(ci.mean, 4.2); near(ci.half, 1.0389);
  near(S.bayesAvg([5, 5], 3, 5), (15 + 10) / 7);
  const w = S.wilson(24, 40); near(w.low, 0.446); near(w.high, 0.7365);
});

test('rater normalisation rewards a harsh fan\'s rare high score', () => {
  const rows = [
    ...[2, 2, 2, 4].map((v, i) => ({ rater: 'harsh', value: v, i })),
    ...[5, 5, 5, 4].map((v, i) => ({ rater: 'easy', value: v, i })),
  ];
  const n = S.normalizeRaters(rows);
  const harsh4 = n.find(r => r.rater === 'harsh' && r.value === 4), easy4 = n.find(r => r.rater === 'easy' && r.value === 4);
  assert.ok(harsh4.adjusted > easy4.adjusted);
});

test('sentiment understands tags, emoji, Romanian and negation', () => {
  assert.strictEqual(S.sentiment('this hook is fire 🔥'), 'positive');
  assert.strictEqual(S.sentiment('too long, boring'), 'negative');
  assert.strictEqual(S.sentiment('nu e bun'), 'negative');
  assert.strictEqual(S.sentiment('', 'too-long'), 'negative');
  assert.strictEqual(S.sentiment('ok'), 'neutral');
});

const T = { versions: [{ label: 'A' }, { label: 'B' }] };
function fans(n) {
  return Array.from({ length: n }, (_, i) => ({
    fanId: `f${i}`, favorite: i % 5 === 0 ? 0 : 1, events: [],
    ratings: { 0: { hook: 2 + (i % 2), vocals: 3, production: 3, vibe: 2 }, 1: { hook: 5 - (i % 2), vocals: 4, production: 4, vibe: 5 } },
    notes: i < 4 ? [{ v: 0, t: 10 + i, text: 'too long and boring', tag: 'too-long' }, { v: 1, t: 30, text: 'hook is fire', tag: 'hook' }] : [],
  }));
}

test('analysis: significant winner, criteria comparison and negative notes', () => {
  const r = analyze(T, fans(30));
  assert.strictEqual(r.raters, 30);
  assert.ok(r.votes.significant, 'B wins 80/20 with 30 fans');
  const hook = r.comparisons.find(c => c.key === 'hook');
  assert.strictEqual(hook.best, 1); assert.ok(hook.significant);
  assert.ok(r.versions[1].overall.mean > r.versions[0].overall.mean);
  assert.ok(r.versions[1].criteria[0].low < r.versions[1].criteria[0].adjusted);
  assert.strictEqual(r.noteStats[0].negative, 4);
  assert.ok(r.findings.some(f => f.includes('negative comments')));
});

test('analysis: too few fans is not called significant', () => {
  const r = analyze(T, fans(3));
  assert.strictEqual(r.votes.significant, false);
  assert.ok(r.findings[0].includes('not significant'));
});

test('fan reveal shows only the fan\'s own review, no crowd numbers', () => {
  const all = fans(10), me = all[1];
  const r = fanReveal(T, all, me);
  assert.strictEqual(r.myPick, 1); assert.strictEqual(r.versions[1].label, 'B');
  for (const k of ['total', 'agree', 'crowdRanking', 'fanNumber', 'badge']) assert.ok(!(k in r), k);
  for (const v of r.versions) assert.deepStrictEqual(Object.keys(v).sort(), ['idx', 'label']);
  assert.ok(Array.isArray(r.traits));
});

test('concert analysis ranks songs and flags the weak one', () => {
  const c = { setlist: ['Opener', 'Hit', 'Ballad'] };
  const reviews = Array.from({ length: 20 }, (_, i) => ({
    fanId: `r${i}`, comment: i === 0 ? 'insane energy, best show' : '',
    songs: { 0: { score: 3 + (i % 2) }, 1: { score: 5, tags: ['sing-along'] }, 2: { score: 1 + (i % 2), tags: ['bathroom-break'] } },
    criteria: { sound: 3, energy: 5, setlist: 4, crowd: 4 },
  }));
  const r = analyzeConcert(c, reviews);
  assert.strictEqual(r.ranked[0], 1);
  assert.strictEqual(r.verdicts[1].verdict, 'highlight');
  assert.strictEqual(r.verdicts[2].verdict, 'rework');
  assert.strictEqual(r.songs[1].tags[0].tag, 'sing-along');
  assert.ok(r.findings.some(f => f.includes('Sound')));
  assert.strictEqual(r.comments[0].sentiment, 'positive');
});

test('Friedman test on rankings', () => {
  // everyone agrees: 0 > 1 > 2
  const same = Array.from({ length: 10 }, () => [0, 1, 2]);
  const f = S.friedman(same, 3);
  near(f.x2, 20); assert.ok(f.p < 0.001); assert.deepStrictEqual(f.rankSums, [10, 20, 30]);
  // perfectly balanced: no preference
  const bal = [[0, 1, 2], [1, 2, 0], [2, 0, 1], [0, 2, 1], [1, 0, 2], [2, 1, 0]];
  const g = S.friedman(bal, 3);
  near(g.x2, 0); near(g.p, 1);
  assert.strictEqual(S.friedman([[0, 1]], 2), null);
});

test('rank stats, winner rule and reveal with rankings', () => {
  const { aggregate, rankStats } = require('../lib/aggregate');
  const T3 = { versions: [{ label: 'A', duration: 10 }, { label: 'B', duration: 10 }, { label: 'C', duration: 10 }] };
  const sessions = [
    { fanId: 'a', ranking: [1, 0, 2], favorite: 1, events: [], reached: {} },
    { fanId: 'b', ranking: [0, 1, 2], favorite: 0, events: [], reached: {} },
    { fanId: 'c', ranking: [1, 2, 0], favorite: 1, events: [], reached: {} },
    { fanId: 'd', ranking: [0, 2, 1], favorite: 0, events: [], reached: {} },
    { fanId: 'old', favorite: 1, events: [], reached: {} }, // old client: favourite only
  ];
  const rs = rankStats(3, sessions);
  assert.deepStrictEqual(rs[1].rankDist, [2, 1, 1]);
  assert.strictEqual(rs[1].firsts, 3); assert.strictEqual(rs[0].firsts, 2);
  assert.strictEqual(rs[0].avgRank, 1.75); assert.strictEqual(rs[1].avgRank, 1.75); assert.strictEqual(rs[2].avgRank, 2.5);
  assert.strictEqual(rs[0].borda, 5); assert.strictEqual(rs[2].borda, 2);
  assert.strictEqual(aggregate(T3, sessions).winner, 1, 'most 1st places');
  // tie on 1st places -> better average rank wins
  const tie = sessions.slice(0, 4).concat({ fanId: 'e', ranking: [0, 1, 2], favorite: 0, events: [], reached: {} },
    { fanId: 'f', ranking: [1, 0, 2], favorite: 1, events: [], reached: {} });
  const r = aggregate(T3, tie); // A: 3 firsts, B: 3 firsts; A avg (1+2+3+1+1+2)/6... compare
  const a = r.versions[0], b = r.versions[1];
  assert.strictEqual(a.votes, b.votes);
  assert.strictEqual(r.winner, a.avgRank <= b.avgRank ? 0 : 1);
  const st = analyze(T3, sessions);
  assert.strictEqual(st.ranking.count, 4); assert.ok(st.ranking.friedman);
  const rv = fanReveal(T3, sessions, sessions[2]);
  assert.deepStrictEqual(rv.myRanking, [1, 2, 0]);
  assert.ok(!('crowdRanking' in rv));
  assert.deepStrictEqual(fanReveal(T3, sessions, sessions[4]).myRanking, [1], 'old client');
});
