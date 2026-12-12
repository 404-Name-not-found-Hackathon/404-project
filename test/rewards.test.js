const test = require('node:test');
const assert = require('node:assert');
const RW = require('../lib/rewards');

const T = { versions: [{ duration: 30 }, { duration: 30 }] };
const full = { reached: { 0: 30, 1: 30 }, ranking: [1, 0], favorite: 1, events: [] };
const ratings = { 0: { hook: 3, vocals: 4, production: 3, vibe: 3 }, 1: { hook: 5, vocals: 4, production: 5, vibe: 4 } };

test('earning rules: 10 for a finished test, +5 ratings, +5 comment', () => {
  assert.strictEqual(RW.trackPoints(T, full).earned, 10);
  assert.strictEqual(RW.trackPoints(T, { ...full, ratings }).earned, 15);
  assert.strictEqual(RW.trackPoints(T, { ...full, ratings, notes: [{ v: 1, t: 4, tag: 'hook', text: 'great hook' }] }).earned, 20);
  assert.strictEqual(RW.trackPoints(T, { ...full, ranking: null, favorite: 0 }).earned, 10, 'older pages send only a favourite');
  assert.strictEqual(RW.trackPoints(T, { ...full, ranking: null, favorite: null }).earned, 0);
});

test('guards: own track, rushed, not half of every version, daily cap', () => {
  assert.strictEqual(RW.trackPoints(T, full, { isOwn: true }).earned, 0);
  const rushed = RW.trackPoints(T, { ...full, reached: { 0: 10, 1: 10 } });
  assert.strictEqual(rushed.earned, 0); assert.match(rushed.reason, /Too quick/);
  assert.strictEqual(RW.trackPoints(T, { ...full, reached: { 0: 30, 1: 12 } }).earned, 0, 'under half of version 2');
  assert.strictEqual(RW.trackPoints(T, { ...full, ratings }, { earnedToday: 50 }).earned, 10, 'only 10 left today');
  const capped = RW.trackPoints(T, full, { earnedToday: 60 });
  assert.strictEqual(capped.earned, 0); assert.match(capped.reason, /Daily limit/);
});

test('quality: listening share scales points, red flags cost 25% each, opinions never matter', () => {
  const half = RW.trackPoints(T, { ...full, reached: { 0: 15, 1: 15 } });
  assert.strictEqual(half.quality, 0.7); assert.strictEqual(half.earned, 7); assert.match(half.reason, /quality 70%/);
  const same = { 0: { hook: 5, vocals: 5, production: 5, vibe: 5 }, 1: { hook: 5, vocals: 5, production: 5, vibe: 5 } };
  const flat = RW.trackPoints(T, { ...full, ratings: same });
  assert.deepStrictEqual(flat.flags, ['same-rating-everywhere']); assert.strictEqual(flat.earned, 11);
  const contra = RW.trackQuality(T, { ...full, ranking: [0, 1],   // #1 rated much lower than last place
    ratings: { 0: { hook: 2, vocals: 2, production: 2, vibe: 2 }, 1: { hook: 5, vocals: 4, production: 5, vibe: 4 } } });
  // a small gap is normal (people rank by gut feeling): no flag
  assert.deepStrictEqual(RW.trackQuality(T, { ...full, ranking: [0, 1], ratings }).flags, []);
  assert.ok(contra.flags.includes('ranking-contradicts-ratings'));
  const said = RW.trackQuality(T, { ...full, ratings, notes: [{ v: 1, t: 3, text: 'boring, too long' }] }); // 4.5 avg but negative
  assert.ok(said.flags.includes('comment-contradicts-rating'));
  const spam = RW.trackQuality(T, { ...full, events: Array.from({ length: 60 }, (_, i) => ({ v: 0, t: i * 0.5, type: 'love' })) });
  assert.ok(spam.flags.includes('tap-spam'));
  // a fan who hated everything (honestly) earns exactly as much as a fan who loved everything
  const low = { 0: { hook: 1, vocals: 2, production: 1, vibe: 2 }, 1: { hook: 2, vocals: 1, production: 2, vibe: 1 } };
  const high = { 0: { hook: 4, vocals: 5, production: 4, vibe: 5 }, 1: { hook: 5, vocals: 4, production: 5, vibe: 4 } };
  assert.strictEqual(RW.trackPoints(T, { ...full, ranking: [0, 1], ratings: low }).earned, RW.trackPoints(T, { ...full, ranking: [1, 0], ratings: high }).earned);
});

test('concert points: 15 + 5 for a written review, quality for coverage and flags', () => {
  const C = { setlist: ['a', 'b', 'c', 'd', 'e', 'f'] };
  const songs = { 0: { score: 4 }, 1: { score: 5 }, 2: { score: 3 }, 3: { score: 4 }, 4: { score: 2 }, 5: { score: 5 } };
  assert.strictEqual(RW.concertPoints(C, { songs, criteria: { sound: 3 } }).earned, 15);
  assert.strictEqual(RW.concertPoints(C, { songs, criteria: { sound: 3 }, comment: 'Great energy, sound a bit muddy' }).earned, 20);
  assert.strictEqual(RW.concertPoints(C, { songs }, { isOwn: true }).earned, 0);
  const one = RW.concertPoints(C, { songs: { 0: { score: 4 } } });
  assert.ok(one.flags.includes('few-songs')); assert.ok(one.earned < 15);
  const flat = RW.concertQuality(C, { songs: Object.fromEntries(C.setlist.map((_, i) => [i, { score: 5 }])), criteria: { sound: 5, energy: 5 } });
  assert.ok(flat.flags.includes('same-rating-everywhere'));
});

test('voucher codes: 8 characters, no 0/O/1/I, unique', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) { const c = RW.voucherCode(x => seen.has(x)); assert.match(c, /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$/); seen.add(c); }
  assert.strictEqual(seen.size, 500);
});
