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
