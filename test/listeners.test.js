const test = require('node:test');
const assert = require('node:assert');
const L = require('../lib/listeners');

const ver = n => Array.from({ length: n }, (_, i) => ({ label: `V${i}`, duration: 40 }));
// a review: full ranking best first, heard everything, some love taps, ratings
const review = (key, ranking, at, like = 0.8) => ({
  id: `${key}-${at}`, at, fanId: key, userId: null, ranking, favorite: ranking[0],
  reached: { 0: 40 * like, 1: 40 * like, 2: 40 * like }, events: like > 0.5 ? [{ v: 0, t: 5, type: 'love' }, { v: 1, t: 9, type: 'love' }] : [{ v: 0, t: 5, type: 'drop' }],
  ratings: { 0: { hook: like > 0.5 ? 5 : 2 } },
});

// 6 previews, 3 versions each. The crowd (8 people) mostly likes version 1, a bit of 2.
// "hit" always picks the crowd's favourite, "mav" always picks the crowd's least favourite.
function world() {
  const tests = {}, sessions = {};
  for (let i = 0; i < 6; i++) {
    const id = `t${i}`; tests[id] = { id, versions: ver(3), genres: i < 3 ? ['rock'] : ['pop'] };
    const list = [];
    for (let c = 0; c < 8; c++) list.push(review(`crowd${c}`, (c + i) % 3 === 0 ? [2, 1, 0] : [1, 2, 0], 1000 + c)); // right about 2 times in 3
    list.push(review('hit', [1, 2, 0], 50));                     // early, and right every time
    list.push(review('mav', [0, 2, 1], 2000, i < 3 ? 0.95 : 0.2)); // loves the rock ones, not the pop ones
    sessions[id] = list;
  }
  tests.solo = { id: 'solo', versions: ver(3) };
  sessions.solo = [review('once', [1, 0, 2], 1)];
  return { tests, sessions };
}

test('archetypes: hitmaker beats the typical listener, maverick goes against the crowd, one review = new ear', () => {
  const P = L.buildProfiles(world());
  const hit = P.get('f:hit'), mav = P.get('f:mav');
  assert.strictEqual(hit.archetype, 'hitmaker');
  assert.ok(hit.early, 'called it before most others');
  assert.strictEqual(hit.record.hits, 6); assert.strictEqual(hit.record.judged, 6);
  assert.ok(hit.lift > 1.2 && hit.lift <= 2.5, `lift ${hit.lift}`);
  assert.strictEqual(mav.archetype, 'maverick');
  assert.ok(mav.lift < 1);
  assert.strictEqual(P.get('f:once').archetype, 'new');
  assert.strictEqual(P.get('f:crowd1').archetype, 'balanced');
});

test('genre affinity grows with liking: the maverick speaks for rock, not pop', () => {
  const mav = L.buildProfiles(world()).get('f:mav');
  assert.ok(mav.affinity.rock > mav.affinity.pop * 2, JSON.stringify(mav.affinity));
  assert.ok(mav.affinity.rock >= L.GENRE_MIN);
  assert.deepStrictEqual(mav.genres, ['rock']);
  // one liked review is not enough to be a full "Rock ear"
  const one = L.buildProfiles({ tests: { a: { id: 'a', versions: ver(2), genres: ['rock'] } }, sessions: { a: [review('x', [0, 1], 1, 1)] } }).get('f:x');
  assert.ok(one.affinity.rock <= 0.5);
});

test('leave-one-out: the preview being analysed does not count in anyone\'s record', () => {
  const P = L.buildProfiles({ ...world(), exclude: 't0' });
  assert.strictEqual(P.get('f:hit').record.judged, 5);
});

test('released version is the reference when the artist said which one came out', () => {
  const w = world(); for (const t of Object.values(w.tests)) t.released = { v: 0 };
  const P = L.buildProfiles(w);
  assert.strictEqual(P.get('f:mav').record.hits, 6, 'the maverick picked 0 every time, and 0 came out');
  assert.notStrictEqual(P.get('f:mav').archetype, 'maverick');
});

test('stated taste counts: favourite genres and followed artists', () => {
  const users = { u1: { id: 'u1', role: 'listener', genres: ['jazz'] }, a1: { id: 'a1', role: 'artist', genres: ['metal'] } };
  const w = { tests: { a: { id: 'a', versions: ver(2), ownerId: 'a1' } }, sessions: { a: [{ ...review('k', [0, 1], 1), userId: 'u1' }] }, users, follows: { u1: ['a1'] } };
  const p = L.buildProfiles(w).get('u:u1');
  assert.ok(p.affinity.jazz > 0 && p.affinity.metal > 0, JSON.stringify(p.affinity));
  assert.ok(p.affinity.metal > p.affinity.jazz, 'reviewed a metal artist (artist genres) and follows them');
});

test('weightedVote: shares, winner, effective sample size', () => {
  const s = [{ favorite: 0 }, { favorite: 1 }, { favorite: 1 }];
  const plain = L.weightedVote(2, s, () => 1);
  assert.deepStrictEqual(plain.shares, [0.33, 0.67]); assert.strictEqual(plain.winner, 1); assert.strictEqual(plain.nEff, 3);
  const w = L.weightedVote(2, s, x => (x === s[0] ? 4 : 1));
  assert.strictEqual(w.winner, 0); assert.ok(w.nEff < 3);
});

test('lens report and filter', () => {
  const w = world(), P = L.buildProfiles({ ...w, exclude: 't0' });
  const rep = L.lensReport({ test: w.tests.t0, sessions: w.sessions.t0, profiles: P, genreLabels: { rock: 'Rock' } });
  assert.strictEqual(rep.mix.hitmaker, 1); assert.strictEqual(rep.mix.maverick, 1);
  assert.strictEqual(rep.hitmakers.winner, 1);
  assert.ok(rep.genres.some(g => g.key === 'rock' && g.own));
  assert.strictEqual(rep.voices[0].archetype, 'hitmaker');
  assert.strictEqual(L.lensFilter(w.sessions.t0, P, 'maverick').length, 1);
  assert.ok(L.lensFilter(w.sessions.t0, P, 'genre:rock').some(s => s.fanId === 'mav'));
  assert.ok(L.validLens('genre:rock', ['rock'])); assert.ok(!L.validLens('genre:x', ['rock'])); assert.ok(!L.validLens('boss', []));
});

test('kendall tau', () => {
  assert.strictEqual(L.kendall([0, 1, 2], [3, 2, 1]), 1);
  assert.strictEqual(L.kendall([2, 1, 0], [3, 2, 1]), -1);
});
