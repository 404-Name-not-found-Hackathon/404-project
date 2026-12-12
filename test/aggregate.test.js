const test = require('node:test');
const assert = require('node:assert');
const { aggregate } = require('../lib/aggregate');

const t = { versions: [{ label: 'A', duration: 30 }, { label: 'B', duration: 30 }] };

test('picks the version with most votes as winner', () => {
  const sessions = [
    { events: [{ v: 1, t: 10.2, type: 'love' }], reached: { 0: 5, 1: 30 }, favorite: 1 },
    { events: [{ v: 0, t: 4, type: 'drop' }], reached: { 0: 4.5, 1: 30 }, favorite: 1 },
  ];
  const r = aggregate(t, sessions);
  assert.strictEqual(r.winner, 1);
  assert.strictEqual(r.versions[1].love[10], 1);
  assert.strictEqual(r.versions[0].drop[4], 1);
  assert.strictEqual(r.versions[1].retention[29], 1);
  assert.ok(r.versions[0].retention[10] === 0);
});

test('works with no sessions', () => {
  const r = aggregate(t, []);
  assert.strictEqual(r.winner, null);
  assert.strictEqual(r.versions[0].love.length, 30);
});

test('no duration: falls back to the furthest point a fan reached', () => {
  const nd = { versions: [{ label: 'A', duration: null }, { label: 'B', duration: null }] };
  const sessions = [
    { events: [{ v: 0, t: 3, type: 'love' }, { v: 1, t: 12.4, type: 'love' }], reached: { 0: 20.3, 1: 12.9 }, favorite: 0 },
  ];
  const r = aggregate(nd, sessions);
  assert.strictEqual(r.versions[0].duration, 21);
  assert.strictEqual(r.versions[0].love.length, 21);
  assert.strictEqual(r.versions[1].duration, 13);
  assert.strictEqual(r.versions[1].love[12], 1);
  for (const v of r.versions) {
    assert.ok(v.retention.every(x => x >= 0 && x <= 1));
    assert.ok(v.completion > 0.9 && v.completion <= 1);
  }
});

test('no duration and no data: does not crash and gives a 1-second track', () => {
  const nd = { versions: [{ label: 'A' }, { label: 'B' }] };
  const r = aggregate(nd, [{ events: [], reached: {}, favorite: null }]);
  assert.strictEqual(r.versions[0].duration, 1);
  assert.strictEqual(r.versions[0].listeners, 0);
  assert.strictEqual(r.versions[0].completion, 0);
  assert.strictEqual(r.totalVotes, 0);
});

test('a single fan: winner, retention and clip come from that one session', () => {
  const sessions = [{
    events: [12, 13, 14, 15].map(s => ({ v: 0, t: s + 0.3, type: 'love' })).concat({ v: 1, t: 2, type: 'drop' }),
    reached: { 0: 30, 1: 10 }, favorite: 0,
  }];
  const r = aggregate(t, sessions);
  assert.strictEqual(r.sessions, 1);
  assert.strictEqual(r.winner, 0);
  assert.strictEqual(r.versions[0].votes, 1);
  assert.strictEqual(r.versions[0].listeners, 1);
  assert.strictEqual(r.versions[0].completion, 1);
  assert.strictEqual(r.versions[1].retention[5], 1);   // still there at 0:06
  assert.strictEqual(r.versions[1].retention[15], 0);  // gone after 0:10
  const clip = r.versions[0].bestClip;
  assert.ok(clip && clip.start <= 12 && clip.end >= 16, 'best clip covers the love taps');
  assert.ok(r.insights[0].startsWith('A wins: 100%'));
});

test('taps after the end of the track are ignored', () => {
  const sessions = [{
    events: [
      { v: 0, t: 29.2, type: 'love' },   // last second: counted
      { v: 0, t: 30.4, type: 'love' },   // within 0.5s of the end: counted (timer rounding)
      { v: 0, t: 45, type: 'love' },     // way after the end: ignored
      { v: 0, t: 31, type: 'drop' },     // after the end: ignored
    ],
    reached: { 0: 35, 1: 30 }, favorite: 0,
  }];
  const r = aggregate(t, sessions);
  const a = r.versions[0];
  assert.strictEqual(a.love.length, 30);
  assert.strictEqual(a.loveTotal, 2);
  assert.strictEqual(a.dropTotal, 0);
  assert.strictEqual(a.love[29], 2);
  assert.strictEqual(a.completion, 1);   // reached > duration is capped at 100%
});
