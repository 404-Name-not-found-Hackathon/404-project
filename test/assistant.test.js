const test = require('node:test');
const assert = require('node:assert');
const AI = require('../lib/assistant');

const ctx = { name: 'Nora Vey', bio: '', followers: 10,
  previews: [{ id: 'own1', title: 'Neon Rain', versions: 3, visibility: 'link', maxListens: 100, listens: 5, expired: false }],
  concerts: [{ id: 'show1', venue: 'Hala 7', date: '20 Dec', setlist: ['A'] }] };

test('normalizePlan clamps, fills and drops what is not allowed', () => {
  const p = AI.normalizePlan({ summary: 'x', actions: [
    { type: 'create_reward', title: 'Free ticket', cost: 5, stock: 9999, concertRef: 'c1', why: 'w' },
    { type: 'create_preview', title: 'Glass Heart', versions: 7, labels: ['A'], visibility: 'everyone', maxListens: -3 },
    { type: 'update_preview', previewId: 'not-mine', maxListens: 5 },
    { type: 'update_preview', previewId: 'own1', maxListens: 999999 },
    { type: 'delete_everything' },
    { type: 'create_concert', ref: 'c1', venue: 'Control', setlist: 'One\nTwo' },
    { type: 'update_profile', bio: '' },
  ] }, ctx);
  const types = p.actions.map(a => a.type);
  assert.deepStrictEqual(types, ['create_concert', 'create_reward', 'create_preview', 'update_preview'], 'shows first, junk dropped');
  const r = p.actions[1]; assert.strictEqual(r.cost, 20); assert.strictEqual(r.stock, 500); assert.strictEqual(r.concertRef, 'c1');
  const pv = p.actions[2]; assert.strictEqual(pv.versions, 3); assert.deepStrictEqual(pv.labels, ['A', 'Version B', 'Version C']);
  assert.strictEqual(pv.visibility, 'link'); assert.strictEqual(pv.maxListens, null);
  assert.strictEqual(p.actions[3].maxListens, 10000);
  assert.deepStrictEqual(p.actions[0].setlist, ['One', 'Two']);
  assert.ok(p.warnings.some(w => /not yours/.test(w)));
});

test('a ticket can only point at a show in the plan or one of the artist\'s shows', () => {
  const p = AI.normalizePlan({ actions: [{ type: 'create_reward', concertRef: 'someone-elses-show' }, { type: 'create_reward', concertRef: 'show1' }] }, ctx);
  assert.strictEqual(p.actions[0].concertRef, null); assert.strictEqual(p.actions[1].concertRef, 'show1');
});

test('rules fallback understands common requests in English and Romanian', () => {
  const en = AI.rulesPlan('I have 3 mixes of "Neon Rain 2". Followers only, max 300 listens. I play at Hala 7 on 20 Dec, 10 free tickets for 150 points.', ctx);
  const pv = en.actions.find(a => a.type === 'create_preview');
  assert.strictEqual(pv.title, 'Neon Rain 2'); assert.strictEqual(pv.versions, 3); assert.strictEqual(pv.visibility, 'followers'); assert.strictEqual(pv.maxListens, 300);
  const show = en.actions.find(a => a.type === 'create_concert'); assert.strictEqual(show.venue, 'Hala 7'); assert.strictEqual(show.date, '20 Dec');
  const rw = en.actions.find(a => a.type === 'create_reward'); assert.strictEqual(rw.stock, 10); assert.strictEqual(rw.cost, 150); assert.strictEqual(rw.concertRef, show.ref);
  const ro = AI.rulesPlan('Am 2 variante pentru "Fără semnal", doar pentru urmăritori, maxim 200 de ascultări', ctx);
  const p2 = ro.actions[0]; assert.strictEqual(p2.title, 'Fără semnal'); assert.strictEqual(p2.visibility, 'followers'); assert.strictEqual(p2.maxListens, 200);
  assert.strictEqual(AI.rulesPlan('hello', ctx).actions.length, 0);
});

test('makePlan uses DeepSeek when there is a key, and falls back to rules when it fails', async () => {
  const old = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'test';
  const calls = [];
  const ok = async (url, opts) => { calls.push({ url, body: JSON.parse(opts.body), auth: opts.headers.Authorization });
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ summary: 'S', actions: [{ type: 'update_profile', bio: 'Synth-pop', why: 'w' }] }) } }] }) }; };
  const p = await AI.makePlan('set my bio', ctx, ok);
  assert.strictEqual(p.source, 'deepseek'); assert.strictEqual(p.actions[0].bio, 'Synth-pop');
  assert.match(calls[0].url, /\/chat\/completions$/); assert.strictEqual(calls[0].auth, 'Bearer test');
  assert.deepStrictEqual(calls[0].body.response_format, { type: 'json_object' });
  assert.ok(calls[0].body.messages[1].content.includes('Neon Rain'), 'the artist context is sent');
  const bad = async () => ({ ok: false, status: 500, text: async () => 'boom' });
  const f = await AI.makePlan('3 versions of "X", 10 tickets', ctx, bad);
  assert.strictEqual(f.source, 'rules'); assert.ok(f.error); assert.ok(f.actions.length >= 2);
  delete process.env.DEEPSEEK_API_KEY;
  assert.strictEqual((await AI.makePlan('3 versions of "X"', ctx, ok)).source, 'rules', 'no key: rules, no call');
  if (old !== undefined) process.env.DEEPSEEK_API_KEY = old;
});

test('without AI, a change is read first and the original request fills in the rest', async () => {
  const p = await AI.makePlan('make it 500 listens', ctx, undefined, { prompt: 'Test 3 versions of "Neon Rain 2", followers only, 300 listens', actions: [] });
  const pv = p.actions[0];
  assert.strictEqual(p.source, 'rules'); assert.strictEqual(pv.maxListens, 500); assert.strictEqual(pv.versions, 3); assert.strictEqual(pv.visibility, 'followers');
});

test('rules fallback understands common changes', async () => {
  const base = { prompt: 'Make a preview of "Glass Heart" with 2 versions, only for my followers, first 200 fans. Offer 10 free tickets.', actions: [] };
  const a = (await AI.makePlan('No listen limit', ctx, undefined, base)).actions;
  assert.strictEqual(a[0].maxListens, null); assert.strictEqual(a[0].visibility, 'followers');
  const b = (await AI.makePlan('Drop the tickets', ctx, undefined, base)).actions;
  assert.ok(!b.some(x => x.type === 'create_reward'));
  const c = (await AI.makePlan('Add a third version', ctx, undefined, base)).actions;
  assert.strictEqual(c[0].versions, 3);
  assert.strictEqual(AI.rulesPlan('2 versions of "X", anyone can listen', ctx).actions[0].visibility, 'link');
});

test('rules fallback: bios, changes to an existing preview, version names, songs, unquoted titles', () => {
  const bio = AI.rulesPlan('Change my bio to: Bucharest synth-pop, new single out in March', ctx).actions;
  assert.deepStrictEqual(bio.map(a => a.type), ['update_profile'], 'a bio that mentions a single is not a new preview');
  assert.strictEqual(bio[0].bio, 'Bucharest synth-pop, new single out in March');
  assert.strictEqual(AI.rulesPlan('schimbă bio-ul meu în: synth-pop din București', ctx).actions[0].bio, 'synth-pop din București');
  const upd = AI.rulesPlan('make "Neon Rain" followers only', ctx).actions;
  assert.deepStrictEqual(upd.map(a => [a.type, a.previewId, a.visibility]), [['update_preview', 'own1', 'followers']], 'changed, not created twice');
  assert.strictEqual(AI.rulesPlan('set the listen limit of Neon Rain to 500', ctx).actions[0].maxListens, 500);
  assert.strictEqual(AI.rulesPlan('scoate limita la Neon Rain', ctx).actions[0].maxListens, null);
  assert.strictEqual(AI.rulesPlan('test "Neon Rain" with 2 versions', ctx).actions[0].type, 'create_preview', 'a version count means a new test');
  const lab = AI.rulesPlan('testează noua mea piesă Glass cu 2 versiuni: Original și Acustic', ctx).actions[0];
  assert.strictEqual(lab.title, 'Glass'); assert.deepStrictEqual(lab.labels, ['Original', 'Acustic']);
  assert.strictEqual(AI.rulesPlan('I want to test my new single Glass Heart with two mixes', ctx).actions[0].title, 'Glass Heart');
  const show = AI.rulesPlan('Create a show at Expirat on 3 Jan with songs Intro, Neon, Encore', ctx).actions[0];
  assert.deepStrictEqual(show.setlist, ['Intro', 'Neon', 'Encore']);
  const tix = AI.rulesPlan('give 5 free tickets for my show at Hala 7', ctx).actions;
  assert.deepStrictEqual(tix.map(a => [a.type, a.concertRef]), [['create_reward', 'show1']], 'tickets go to the show they already have');
});
