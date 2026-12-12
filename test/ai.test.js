const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { aggregate } = require('../lib/aggregate');

const t = { title: 'Song', artist: 'X', versions: [{ label: 'A', duration: 30 }, { label: 'B', duration: 30 }] };
const sessions = [
  { events: [{ v: 1, t: 10, type: 'love' }, { v: 0, t: 4, type: 'drop' }], reached: { 0: 5, 1: 30 }, favorite: 1 },
  { events: [{ v: 0, t: 3, type: 'drop' }], reached: { 0: 4, 1: 30 }, favorite: 1 },
];

test('falls back to rule-based notes without an API key', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const { producerNotes } = require('../lib/ai');
  const r = await producerNotes(t, aggregate(t, sessions));
  assert.strictEqual(r.source, 'rules');
  assert.ok(r.notes.length >= 2);
  assert.match(r.notes[0].title, /Release B/);
});

test('uses Claude when a key is set, and parses its JSON', async () => {
  let body;
  const srv = http.createServer((req, res) => {
    let s = ''; req.on('data', c => (s += c)); req.on('end', () => {
      body = JSON.parse(s);
      res.end(JSON.stringify({ content: [{ type: 'text', text: 'Here:\n[{"title":"Ship B","detail":"Fans stayed."},{"title":"Cut A intro","detail":"0:03 loses them."}]' }] }));
    });
  }).listen(0);
  process.env.ANTHROPIC_API_KEY = 'test';
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  delete require.cache[require.resolve('../lib/ai')];
  const { producerNotes } = require('../lib/ai');
  const r = await producerNotes(t, aggregate(t, sessions));
  srv.close();
  assert.strictEqual(r.source, 'ai');
  assert.deepStrictEqual(r.notes.map(n => n.title), ['Ship B', 'Cut A intro']);
  assert.match(body.messages[0].content, /2 fans did a blind test/);
});
