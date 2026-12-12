const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/accounts');

test('password hashing: right password passes, wrong one fails, salts differ', async () => {
  const a = await A.hashPassword('demo1234'), b = await A.hashPassword('demo1234');
  assert.notStrictEqual(a.salt, b.salt); assert.notStrictEqual(a.hash, b.hash);
  assert.strictEqual(await A.verifyPassword('demo1234', a.hash, a.salt), true);
  assert.strictEqual(await A.verifyPassword('demo12345', a.hash, a.salt), false);
  assert.strictEqual(await A.verifyPassword('demo1234', null, null), false);
});

test('registration validation', () => {
  assert.ok(A.validateRegistration({ email: 'x', password: 'demo1234', name: 'A', role: 'artist' }).error);
  assert.ok(A.validateRegistration({ email: 'a@b.ro', password: 'short', name: 'A', role: 'artist' }).error);
  assert.ok(A.validateRegistration({ email: 'a@b.ro', password: 'demo1234', name: ' ', role: 'artist' }).error);
  assert.ok(A.validateRegistration({ email: 'a@b.ro', password: 'demo1234', name: 'A', role: 'admin' }).error);
  assert.deepStrictEqual(A.validateRegistration({ email: ' Ana@Mail.RO ', password: 'demo1234', name: ' Ana  M ', role: 'listener' }),
    { email: 'ana@mail.ro', password: 'demo1234', name: 'Ana M', role: 'listener' });
});

test('signed audio urls: valid for the right file only, until they expire', () => {
  const t = A.signAudio('secret', 'f.mp3', 'u:abc', 1000);
  assert.strictEqual(A.verifyAudio('secret', 'f.mp3', t, 2000), 'u:abc');
  assert.strictEqual(A.verifyAudio('secret', 'g.mp3', t, 2000), null);
  assert.strictEqual(A.verifyAudio('other', 'f.mp3', t, 2000), null);
  assert.strictEqual(A.verifyAudio('secret', 'f.mp3', t, 1000 + A.AUDIO_TTL_MS + 1), null);
  const [exp, , sig] = t.split('.');
  assert.strictEqual(A.verifyAudio('secret', 'f.mp3', `${exp}.${Buffer.from('u:evil').toString('base64url')}.${sig}`, 2000), null);
  assert.strictEqual(A.verifyAudio('secret', 'f.mp3', 'garbage', 2000), null);
});

test('rate limiter blocks after 10 failures in the window', () => {
  const rl = A.rateLimiter({ max: 10, windowMs: 1000 });
  for (let i = 0; i < 9; i++) rl.fail('a', i);
  assert.strictEqual(rl.blocked('a', 10), false);
  rl.fail('a', 10);
  assert.strictEqual(rl.blocked('a', 11), true);
  assert.strictEqual(rl.blocked('a', 1500), false); // window passed
  rl.reset('a'); assert.strictEqual(rl.blocked('a', 11), false);
});
