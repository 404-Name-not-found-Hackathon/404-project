const test = require('node:test');
const assert = require('node:assert');
const Conv = require('../lib/conversations');
const AI = require('../lib/assistant');

test('conversations: per owner, newest first, capped, retry drops the last answer', () => {
  const store = {};
  const a = Conv.create(store, 'u1', 'Set up a test for "Luna" with three versions please, followers only, 300 listens max', 'c1', 1);
  assert.ok(a.title.length <= 60 && a.title.endsWith('…'));
  Conv.append(a, { role: 'user', content: 'hi' }, 2); Conv.append(a, { role: 'assistant', content: 'hello', planId: 'p1', next: ['x'] }, 3);
  Conv.create(store, 'u2', 'other', 'c2', 4);
  assert.deepStrictEqual(Conv.list(store, 'u1').map(c => c.id), ['c1']);
  assert.strictEqual(Conv.get(store, 'c1', 'u2'), null, 'not someone else\'s');
  assert.strictEqual(Conv.remove(store, 'c1', 'u2'), false);
  assert.strictEqual(Conv.dropLastAnswer(a).content, 'hi'); assert.strictEqual(a.messages.length, 1);
  for (let i = 0; i < Conv.MAX_PER_USER + 5; i++) Conv.create(store, 'u3', `n${i}`, `x${i}`, 10 + i);
  assert.strictEqual(Conv.list(store, 'u3').length, Conv.MAX_PER_USER); assert.ok(!store.x0, 'oldest dropped');
  for (let i = 0; i < Conv.MAX_MESSAGES + 10; i++) Conv.append(a, { role: 'user', content: `m${i}` });
  assert.strictEqual(a.messages.length, Conv.MAX_MESSAGES);
});

test('conversations: the model sees each plan with its status', () => {
  const c = { messages: [{ role: 'user', content: 'test "Luna"' }, { role: 'assistant', content: 'Here you go', planId: 'p1' }, { role: 'user', content: 'make it 3 versions' }] };
  const h = Conv.historyForModel(c, { p1: { status: 'draft', actions: [{ type: 'create_preview' }] } });
  assert.ok(h[1].content.includes('not applied yet')); assert.strictEqual(h[2].role, 'user');
});

const ctx = { name: 'X', followers: 3, previews: [], concerts: [] };
const one = a => AI.normalizePlan({ actions: [a] }, ctx);
test('plans: versions follow the names given, never more than 3, no twin names, no made-up title', () => {
  let p = one({ type: 'create_preview', title: 'Luna', versions: 2, labels: ['Original', 'Radio edit', 'Acoustic'] });
  assert.strictEqual(p.actions[0].versions, 3); assert.deepStrictEqual(p.actions[0].labels, ['Original', 'Radio edit', 'Acoustic']);
  p = one({ type: 'create_preview', title: 'Luna', versions: 5, labels: ['A', 'B', 'C', 'D', 'E'] });
  assert.strictEqual(p.actions[0].versions, 3); assert.strictEqual(p.actions[0].askedVersions, 5); assert.ok(p.warnings[0].includes('up to 3'));
  p = one({ type: 'create_preview', title: 'Luna', labels: 'Mix, mix' });
  assert.deepStrictEqual(p.actions[0].labels, ['Mix', 'mix (2)']);
  p = one({ type: 'create_preview', title: '  ', versions: 3 });
  assert.deepStrictEqual(p.actions[0].missing, ['title']); assert.deepStrictEqual(p.actions[0].labels, ['Version A', 'Version B', 'Version C']);
  assert.ok(AI.planProblems(p.actions)[0].includes('title'));
  const two = AI.normalizePlan({ actions: [{ type: 'create_preview', ref: 'p1', title: 'A' }, { type: 'create_preview', ref: 'p1', title: 'B' }] }, ctx);
  assert.notStrictEqual(two.actions[0].ref, two.actions[1].ref, 'two previews never share a ref');
});

test('plans without AI: counts in words (EN + RO), more than 3 is capped, no title = a question', () => {
  const v = q => AI.rulesPlan(q, ctx).actions[0];
  assert.strictEqual(v('test "Luna" cu două variante').versions, 2);
  assert.strictEqual(v('testează "Luna" cu trei variante').versions, 3);
  assert.strictEqual(v('three versions of "Luna"').versions, 3);
  const four = AI.rulesPlan('test cu 4 versiuni pentru "Luna"', ctx);
  assert.strictEqual(four.actions[0].versions, 3); assert.strictEqual(four.actions[0].askedVersions, 4);
  const untitled = AI.rulesPlan('vreau un test cu 3 variante', ctx);
  assert.strictEqual(untitled.actions[0].title, ''); assert.ok(untitled.questions.some(q => /called/.test(q)));
});
